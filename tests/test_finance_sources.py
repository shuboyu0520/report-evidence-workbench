import asyncio

import httpx
import pytest

from app import finance_sources as sources

HK_LINK = "https://www.hkma.gov.hk/gb_chi/news-and-media/press-releases/2025/01/20250102-1/"
FED_LINK = "https://www.federalreserve.gov/newsevents/pressreleases/other20250101a.htm"
FED_XML = f"""<rss><channel>
<item><title>Monetary policy release</title><link>{FED_LINK}</link>
<pubDate>Wed, 1 Jan 2025 12:00:00 GMT</pubDate></item>
<item><title>Missing publication date</title><link>{FED_LINK}</link></item>
</channel></rss>""".encode()


def read_with(monkeypatch, hk_response, fed_response):
    real_client = httpx.AsyncClient
    transport = httpx.MockTransport(
        lambda request: hk_response if str(request.url) == sources.HKMA_FEED else fed_response
    )
    monkeypatch.setattr(sources.httpx, "AsyncClient", lambda **kw: real_client(transport=transport, **kw))
    return asyncio.run(sources.fetch_finance_news())


def test_dated_provenance_deduplication_and_untrusted_links(monkeypatch):
    valid = {"date": "2025-01-02", "title": " 债券发行 ", "link": HK_LINK}
    rejected = [
        {"date": "2099-03-21", "link": HK_LINK + "future/"},
        {"date": "unknown"}, {"link": "https://fake.example/"}, {"title": " "},
        {"link": HK_LINK.replace("www.hkma.gov.hk", "www.hkma.gov.hk@elsewhere.example")},
        {"link": HK_LINK.replace("https://", "http://")}, {"link": HK_LINK + "?url=elsewhere"},
    ]
    hkma = httpx.Response(200, json={"result": {"records": [
        valid, valid, None, *(valid | item for item in rejected),
    ]}})
    assert read_with(monkeypatch, hkma, httpx.Response(200, content=FED_XML)) == [
        {"title": "债券发行", "source": "香港金融管理局", "published_at": "2025-01-02T00:00:00+08:00",
         "url": HK_LINK},
        {"title": "Monetary policy release", "source": "美联储", "published_at": "2025-01-01T12:00:00+00:00",
         "url": FED_LINK},
    ]


@pytest.mark.parametrize("response", [
    httpx.Response(503), httpx.Response(302, headers={"Location": "https://wrong.example/"}),
    httpx.Response(200, content=b"not json"),
    httpx.Response(200, content=b"x" * (sources.MAX_FEED_BYTES + 1)),
    httpx.Response(200, json={"result": {"records": None}}),
])
def test_one_bad_feed_preserves_other(monkeypatch, response):
    entries = read_with(monkeypatch, response, httpx.Response(200, content=FED_XML))
    assert [entry["url"] for entry in entries] == [FED_LINK]


def test_empty_sources_do_not_generate_headlines(monkeypatch):
    assert read_with(monkeypatch, httpx.Response(502), httpx.Response(200, content=b"<broken")) == []
