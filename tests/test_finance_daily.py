import asyncio
from datetime import UTC, datetime, timedelta

import app.finance_daily as daily
from app.db import Database


def test_shared_edition_rollover_and_recovery(tmp_path, monkeypatch):
    clock = datetime(2026, 12, 2, 12, 58, tzinfo=UTC)  # 23:58 Sydney

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return clock.astimezone(tz)

    monkeypatch.setattr(daily, "datetime", Clock)
    calls = []
    offline = False

    async def news():
        calls.append("news")
        await asyncio.sleep(0)
        if offline:
            raise OSError("Network unavailable")
        return [{"published_at": clock.isoformat(), "title": "公告", "source": "发行人",
                 "url": "https://example.org/release"}]

    async def questions(stories, _config, day):
        calls.append(day)
        return [{**stories[0], "question": "财报中披露了哪些风险？"}], "ollama", "qwen"

    monkeypatch.setattr(daily, "fetch_finance_news", news)
    monkeypatch.setattr(daily, "generate_daily_questions", questions)
    db = Database(str(tmp_path / "daily.db"))
    first, second = daily.DailyFinance(db, {}), daily.DailyFinance(db, {})

    async def check():
        nonlocal clock, offline
        a, b = await asyncio.gather(first.edition(), second.edition())
        assert a == b and a["date"] == "2026-12-02" and a["status"] == "fresh"
        assert calls == ["news", "2026-12-02"]
        assert await daily.DailyFinance(db, {}).edition() == a
        clock += timedelta(minutes=3)
        offline = True
        previous = await first.edition()
        assert previous == {**a, "status": "stale"}
        assert await second.edition() == previous
        assert calls.count("news") == 2
        offline = False
        clock += timedelta(seconds=daily.RETRY_SECONDS + 1)
        current = await second.edition()
        assert current["date"] == "2026-12-03" and current["status"] == "fresh"
        assert calls.count("news") == 3

    asyncio.run(check())


def test_unavailable_does_not_invent_items_and_lease_expires(tmp_path, monkeypatch):
    db = Database(str(tmp_path / "empty.db"))
    service = daily.DailyFinance(db, {})

    async def no_news():
        return []

    monkeypatch.setattr(daily, "fetch_finance_news", no_news)
    assert asyncio.run(service.edition())["items"] == []
    day = "2027-01-12"
    assert service.claim(day, 100)[0]
    assert service.claim(day, 101)[:2] == (False, True)
    assert service.claim(day, 101 + daily.LEASE_SECONDS)[0]


def test_calendar_cutoff_and_sydney_daylight_saving():
    now = datetime(2026, 12, 2, 0, 0, tzinfo=UTC)
    current = {"published_at": "2026-12-02T07:00:00+08:00"}
    earlier = {"published_at": "2026-11-26T12:00:00+11:00"}
    assert daily.recent_news([current, earlier, {"published_at": "2026-11-25T12:00:00+11:00"},
                              {"published_at": "2026-12-04T00:00:00+11:00"},
                              {"published_at": "2026-12-01"}], now) == [current, earlier]
    for start, hours in [(datetime(2026, 4, 5, tzinfo=daily.SYDNEY), 25),
                         (datetime(2026, 10, 4, tzinfo=daily.SYDNEY), 23)]:
        assert daily.next_midnight(start) - start.timestamp() == hours * 3600
