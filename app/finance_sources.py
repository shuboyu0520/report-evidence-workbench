"""Fetch dated public releases from the HKMA Open API and the Federal Reserve RSS feed."""

import asyncio
import json
from datetime import UTC, date, datetime, time, timedelta, timezone
from email.utils import parsedate_to_datetime
from xml.etree import ElementTree

import httpx

HKMA_FEED = "https://api.hkma.gov.hk/public/press-releases?lang=sc&pagesize=16"
FED_FEED = "https://www.federalreserve.gov/feeds/press_all.xml"
MAX_FEED_BYTES = 256 * 1024
HONG_KONG = timezone(timedelta(hours=8))


def _release(title, link, published, source, host, prefix):
    if not isinstance(title, str) or not isinstance(link, str) or len(link) > 2048:
        return None
    title = " ".join(title.split())
    if not title or len(title) > 500 or published.tzinfo is None:
        return None
    try:
        url = httpx.URL(link)
    except httpx.InvalidURL:
        return None
    if (url.scheme != "https" or url.host != host or url.port is not None or url.userinfo
            or not url.path.startswith(prefix) or url.query or url.fragment):
        return None
    return {"source": source, "title": title, "url": str(url), "published_at": published.isoformat()}


def _hkma_releases(body):
    payload = json.loads(body)
    if not isinstance(payload, dict) or not isinstance(payload.get("result"), dict):
        return []
    records = payload["result"].get("records")
    if not isinstance(records, list):
        return []
    releases = []
    for record in records:
        if not isinstance(record, dict):
            continue
        try:
            # The HKMA publishes a Hong Kong calendar date without a time of day.
            day = date.fromisoformat(record["date"])
        except (KeyError, TypeError, ValueError):
            continue
        release = _release(
            record.get("title"), record.get("link"), datetime.combine(day, time.min, HONG_KONG),
            "香港金融管理局", "www.hkma.gov.hk", "/gb_chi/news-and-media/press-releases/",
        )
        if release:
            releases.append(release)
    return releases


def _fed_releases(body):
    if b"<!DOCTYPE" in body.upper():
        return []
    root = ElementTree.fromstring(body)
    releases = []
    for record in root.findall("./channel/item"):
        try:
            published = parsedate_to_datetime(record.findtext("pubDate", ""))
        except (TypeError, ValueError, OverflowError):
            continue
        release = _release(
            record.findtext("title"), record.findtext("link"), published,
            "美联储", "www.federalreserve.gov", "/newsevents/pressreleases/",
        )
        if release:
            releases.append(release)
    return releases


async def _read_feed(client, url, parse):
    try:
        async with asyncio.timeout(8), client.stream("GET", url) as response:
            response.raise_for_status()
            body = bytearray()
            async for chunk in response.aiter_bytes():
                if len(body) + len(chunk) > MAX_FEED_BYTES:
                    return []
                body.extend(chunk)
        return parse(bytes(body))
    except (TimeoutError, httpx.HTTPError, ValueError, ElementTree.ParseError):
        return []


async def fetch_finance_news() -> list[dict[str, str]]:
    """Newest first. An unavailable feed does not suppress releases from the other."""
    async with httpx.AsyncClient(timeout=httpx.Timeout(6, connect=3), follow_redirects=False) as client:
        batches = await asyncio.gather(
            _read_feed(client, HKMA_FEED, _hkma_releases),
            _read_feed(client, FED_FEED, _fed_releases),
        )
    releases = [entry for batch in batches for entry in batch]
    releases.sort(key=lambda entry: datetime.fromisoformat(entry["published_at"]), reverse=True)
    now = datetime.now(UTC)
    unique = {}
    for entry in releases:
        if datetime.fromisoformat(entry["published_at"]) <= now:
            unique.setdefault(entry["url"], entry)
    return list(unique.values())[:20]
