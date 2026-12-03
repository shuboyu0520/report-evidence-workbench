"""One public finance edition per Sydney calendar day, shared across workers."""

import asyncio
import json
import logging
from contextlib import asynccontextmanager, suppress
from datetime import UTC, datetime, time, timedelta
from zoneinfo import ZoneInfo

from .finance_questions import generate_daily_questions
from .finance_sources import fetch_finance_news

SYDNEY = ZoneInfo("Australia/Sydney")
RETRY_SECONDS = 15 * 60
LEASE_SECONDS = 90
logger = logging.getLogger(__name__)


def next_midnight(now):
    tomorrow = now.astimezone(SYDNEY).date() + timedelta(days=1)
    return datetime.combine(tomorrow, time.min, SYDNEY).timestamp()


def recent_news(news, now):
    oldest = now.astimezone(SYDNEY).date() - timedelta(days=6)
    recent = []
    for item in news:
        try:
            published = datetime.fromisoformat(item["published_at"])
        except (KeyError, ValueError, TypeError):
            continue
        if (published.tzinfo is not None and published <= now
                and published.astimezone(SYDNEY).date() >= oldest):
            recent.append(item)
    return recent


def edition_view(stored, day):
    if not stored:
        return {"date": day, "status": "unavailable", "engine": "editorial", "items": []}
    edition = json.loads(stored)
    edition["status"] = "fresh" if edition["date"] == day else "stale"
    return edition


class DailyFinance:
    def __init__(self, db, config):
        self.db = db
        self.config = config
        self.lock = asyncio.Lock()
        with db.connect() as con:
            con.execute("""
                CREATE TABLE IF NOT EXISTS finance_daily (
                    id INTEGER PRIMARY KEY CHECK(id=1), attempt_day TEXT NOT NULL DEFAULT '',
                    lease_until REAL NOT NULL DEFAULT 0, retry_at REAL NOT NULL DEFAULT 0,
                    edition TEXT
                )
            """)
            con.execute("INSERT OR IGNORE INTO finance_daily(id) VALUES(1)")

    def claim(self, day, stamp):
        with self.db.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            row = con.execute("SELECT * FROM finance_daily WHERE id=1").fetchone()
            same_day = row["attempt_day"] == day
            if same_day and (row["retry_at"] > stamp or row["lease_until"] > stamp):
                return False, row["lease_until"] > stamp, row["edition"]
            con.execute("UPDATE finance_daily SET attempt_day=?, lease_until=?, retry_at=0 WHERE id=1",
                        (day, stamp + LEASE_SECONDS))
            return True, False, row["edition"]

    async def edition(self):
        async with self.lock:
            while True:
                now = datetime.now(UTC)
                day = now.astimezone(SYDNEY).date().isoformat()
                stamp = now.timestamp()
                claimed, in_progress, stored = self.claim(day, stamp)
                if claimed:
                    break
                if not in_progress or stored:
                    return edition_view(stored, day)
                await asyncio.sleep(0.5)

            payload = None
            retry_at = stamp + RETRY_SECONDS
            try:
                async with asyncio.timeout(LEASE_SECONDS - 5):
                    news = recent_news(await fetch_finance_news(), datetime.now(UTC))
                    if news:
                        items, engine, model = await generate_daily_questions(news, self.config, day)
                        if items:
                            payload = json.dumps({"date": day, "engine": engine, "model": model,
                                                  "items": items}, ensure_ascii=False)
                            retry_at = next_midnight(now)
            except Exception as error:
                logger.warning("Daily finance refresh failed (%s)", type(error).__name__)
            finally:
                with self.db.connect() as con:
                    con.execute("""
                        UPDATE finance_daily SET edition=COALESCE(?, edition), retry_at=?, lease_until=0
                        WHERE id=1 AND attempt_day=? AND lease_until=?
                    """, (payload, retry_at, day, stamp + LEASE_SECONDS))
                    stored = con.execute("SELECT edition FROM finance_daily WHERE id=1").fetchone()[0]
            return edition_view(stored, datetime.now(SYDNEY).date().isoformat())

    async def refresh_loop(self):
        # A newly created store is populated on its first visit. On restart a previous edition
        # is checked immediately. While the service runs, midnight updates need no open browser.
        with self.db.connect() as con:
            started = bool(con.execute("SELECT attempt_day FROM finance_daily WHERE id=1").fetchone()[0])
        while True:
            if started:
                try:
                    await self.edition()
                except Exception as error:
                    logger.warning("Daily finance scheduler failed (%s)", type(error).__name__)
            now = datetime.now(UTC)
            await asyncio.sleep(max(1, min(RETRY_SECONDS, next_midnight(now) - now.timestamp())))
            started = True

    @asynccontextmanager
    async def lifespan(self, _app):
        task = asyncio.create_task(self.refresh_loop())
        try:
            yield
        finally:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task
