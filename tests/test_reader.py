from datetime import date

import httpx
import pytest
from fastapi.testclient import TestClient

from app import reader
from app.main import create_app


@pytest.mark.parametrize(
    ("question", "calendar_year", "expected"),
    [
        ("2026 年第四季度实际营收？", True, "2026-12-31"),
        ("2026 年第四季度实际营收？", False, None),
        ("2026 年第三季度实际营收？", True, None),
        ("2026 年第四季度指引？", True, None),
        ("2026 年第四季度和第二季度的实际营收？", True, None),
        ("期间结束日 2026-12-27 的实际营收？", False, "2026-12-27"),
        ("期间结束日 2026-22-45 的实际营收？", False, None),
    ],
)
def test_cutoff_requires_positive_period_evidence(question, calendar_year, expected):
    end = reader.future_end(question, date(2026, 11, 6), calendar_year)
    assert (end.isoformat() if end else None) == expected


@pytest.fixture
def api(tmp_path):
    return TestClient(
        create_app(tmp_path / "test.sqlite", {"model": "fake", "ollama_url": "http://invalid.test"})
    )


def upload(api, company, day, body=b"Consolidated statement. Revenue 215 million."):
    response = api.post(
        "/reports",
        data={"company": company, "published_on": day, "calendar_year": "true"},
        files={"file": ("input.txt", body)},
    )
    response.raise_for_status()
    return response.json()["id"]


def test_status_does_not_need_model_and_is_exportable(api):
    rid = upload(api, "Co", "2026-10-15")
    result = api.post(
        f"/reports/{rid}/questions",
        json={"mode": "reader", "question": "2026 年第四季度实际营收？", "as_of": "2026-11-06"},
    ).json()
    assert result["verification"] == "not_yet_disclosed"
    assert not result["model_trace"] and result["trace"][0]["period_end"] == "2026-12-31"
    assert (
        api.get(f"/analyses/{result['id']}/export").json()["analysis"]["question"]
        == result["question"]
    )


SYNTHETIC_QUARTER = """Q1 FY 2031 Results:
For the quarter ended March 31, 2031.
CONSOLIDATED STATEMENTS OF OPERATIONS
(USD in millions)
Three Months Ended Fiscal Year Ended
March 31, 2031 March 31, 2030 March 31, 2031 March 31, 2030
Total revenue $92 $64 $781 $552"""


def test_reader_without_model_uses_one_verified_source_row_only(tmp_path):
    api = TestClient(create_app(tmp_path / "offline.sqlite", {"model": "", "ollama_url": ""}))
    report = SYNTHETIC_QUARTER
    question = "2031 财年第一季度集团总营收是多少百万美元？"

    def ask(text, prompt=question):
        rid = upload(api, "Example", "2031-04-20", text.encode())
        response = api.post(f"/reports/{rid}/questions", json={"mode": "reader", "question": prompt})
        response.raise_for_status()
        return response.json()

    result = ask(report)
    assert result["verification"] == "source_earnings_cell" and "92 百万美元" in result["answer"]
    assert result["citations"][0] == {"page": 1, "quote": "Total revenue $92 $64 $781 $552"}
    assert not result["model_trace"]
    assert any(step["tool"] == "select_unique_source_cell" for step in result["trace"])
    for changed in (
        report.replace("USD in millions", "GBP in millions"),
        report.replace("March 31, 2030", "March 31, 2031"),
        report.replace("Three Months Ended Fiscal Year Ended", "Fiscal Year Ended"),
        report + "\nTotal revenue $888 $64 $781 $552",
    ):
        assert ask(changed)["verification"] == "insufficient_evidence"
    missing = ask(report, "公司在加拿大的收入是否单独披露？")
    assert missing["verification"] == "insufficient_evidence" and not missing["citations"]
    assert ask(report, "2031 财年第一季度集团总营收是多少百万英镑？")["verification"] == "insufficient_evidence"


def test_reader_propagates_configured_provider_failure_and_abstention(api, monkeypatch):
    rid = upload(api, "Example", "2031-04-20", SYNTHETIC_QUARTER.encode())
    query = {"mode": "reader", "question": "2031 财年第一季度集团总营收是多少百万美元？"}

    async def unavailable(*args):
        raise httpx.ConnectError("unavailable")

    monkeypatch.setattr(reader, "select_json", unavailable)
    assert api.post(f"/reports/{rid}/questions", json=query).status_code == 502

    async def abstain(*args):
        return {"id": 0}

    monkeypatch.setattr(reader, "select_json", abstain)
    result = api.post(f"/reports/{rid}/questions", json=query).json()
    assert result["verification"] == "insufficient_evidence" and not result["citations"]


def test_absence_in_search_is_not_absence_of_disclosure(api, monkeypatch):
    async def no_hits(*args):
        return [], {"status": "complete"}

    monkeypatch.setattr(reader, "retrieve", no_hits)
    rid = upload(api, "Co", "2026-10-15")
    result = api.post(
        f"/reports/{rid}/questions", json={"mode": "reader", "question": "第三季度的悉尼收入呢？"}
    ).json()
    assert result["verification"] == "insufficient_evidence" and "未披露" not in result["answer"]


@pytest.mark.parametrize(("question", "draft"), [
    ("该地区的收入有多少？", "这份公告未单独披露本季该地区的营收金额。"),
    ("What were this region's sales?", "Revenue was not separately reported for this region."),
    ("这份公告是否单独披露该公司在加拿大的营收金额？", "报告只列了更大地区的收入。"),
    ("公告把该地区的营收单独列出来了吗？", "公告已经列出了该地区的收入。"),
    ("2031 年第二季度客户 ZED 贡献的营收是多少？", "2031 年第二季度营收为 215 百万美元。"),
])
def test_generic_text_cannot_establish_a_country_disclosure(api, monkeypatch, question, draft):
    quote = "Quarterly service revenue was 215 million dollars."
    rid = upload(api, "Example", "2031-04-20", quote.encode())

    async def other_scope(*args):
        return [{"page": 1, "quote": quote}], {"status": "complete"}

    async def unrelated_quote(*args):
        return {"answer": draft, "evidence": [{"page": 1, "quote": quote}]}

    monkeypatch.setattr(reader, "retrieve", other_scope)
    monkeypatch.setattr(reader, "select_json", unrelated_quote)
    result = api.post(f"/reports/{rid}/questions", json={"mode": "reader", "question": question}).json()
    assert result["verification"] == "insufficient_evidence" and not result["citations"]


def test_comparison_rejects_future_or_duplicate_sources(api):
    a, b = upload(api, "early", "2026-10-15"), upload(api, "later", "2026-10-29")
    for sources in ({"company": a, "peer": b}, {"company": a, "peer": a}):
        res = api.post(
            "/reader/compare",
            json={"sources": sources, "as_of": "2026-10-26", "question": "比较营收"},
        )
        assert res.status_code == 422


def test_metadata_on_repeat_upload_is_consistent(api):
    rid = upload(api, "Co", "2026-10-15")
    assert upload(api, "Co", "2026-10-15") == rid
    response = api.post(
        "/reports",
        data={"company": "Co", "published_on": "2027-01-01"},
        files={"file": ("x.txt", b"Consolidated statement. Revenue 215 million.")},
    )
    assert response.status_code == 409


def test_public_reader_and_private_sample_are_available(api):
    assert "台积电这一季" in api.get("/reader").text
    assert "919.77" in api.get("/reader/case.txt").text
