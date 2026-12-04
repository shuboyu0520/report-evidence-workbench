import asyncio
import json

import httpx
import pytest

from app.finance_questions import generate_daily_questions

DAY = "2026-12-02"
PUBLIC = {
    "title": "Monetary policy decision",
    "source": "Central bank",
    "url": "https://central.example/decision",
    "published_at": "2026-12-01T09:00:00+00:00",
}
QUESTION = "公司披露的浮动利率债务和固定利率债务各占多少？"


@pytest.fixture(autouse=True)
def isolate_credentials(monkeypatch):
    for name in ("FINANCE_MODEL_BASE_URL", "FINANCE_MODEL_NAME", "FINANCE_MODEL_API_KEY"):
        monkeypatch.delenv(name, raising=False)


def generate(news, config=None):
    return asyncio.run(generate_daily_questions(news, config or {}, DAY))


def test_questions_use_only_public_inputs_and_keep_source_metadata(monkeypatch):
    async def answer(config, system, payload, events):
        assert payload == {"edition": DAY, "news": [{
            "index": 0, "source": PUBLIC["source"], "title": PUBLIC["title"],
            "published_at": PUBLIC["published_at"],
        }]}
        return {"items": [{"index": 0, "url": "https://wrong.example", "question": QUESTION}]}

    monkeypatch.setattr("app.finance_questions.select_json", answer)
    assert generate([{**PUBLIC, "report": "private report"}], {"model": "qwen"}) == (
        [{**PUBLIC, "question": QUESTION}], "ollama", "qwen",
    )


@pytest.mark.parametrize("bad", [
    {"items": [{"index": 0, "question": "本年利率会不会提高到19.6%？"}]},
    {"items": [{"index": False, "question": QUESTION}]},
    {"items": [{"index": 0, "question": "详情请点击 https://wrong.example？"}]},
    {"items": [{"index": 0, "question": 12}]},
    [],
])
def test_invalid_model_output_falls_back_to_labeled_question(monkeypatch, bad):
    async def answer(*_):
        return bad

    monkeypatch.setattr("app.finance_questions.select_json", answer)
    items, engine, model = generate([PUBLIC], {"model": "qwen"})
    assert (engine, model) == ("editorial", None)
    assert "浮息借款" in items[0]["question"] and items[0]["url"] == PUBLIC["url"]


def test_headlines_prefer_different_publishers_and_questions():
    news = [{**PUBLIC, "source": publisher, "title": f"Title {index}"}
            for index, publisher in enumerate(("A", "A", "A", "B"))]
    items, engine, model = generate(news)
    assert engine == "editorial" and model is None
    assert [item["title"] for item in items] == ["Title 0", "Title 1", "Title 3"]
    assert len({item["question"] for item in items}) == 3


def test_remote_finance_endpoint_never_uses_split_credentials(monkeypatch):
    monkeypatch.setenv("FINANCE_MODEL_BASE_URL", "https://model.example/v1")
    monkeypatch.setenv("FINANCE_MODEL_NAME", "finance-model")
    monkeypatch.setenv("SPLIT_MODEL_API_KEY", "ledger-only-token")
    real_client = httpx.AsyncClient

    def respond(request):
        assert str(request.url) == "https://model.example/v1/chat/completions"
        assert "Authorization" not in request.headers
        payload = json.loads(request.content)
        assert payload["model"] == "finance-model"
        content = json.dumps({"items": [{"index": 0, "question": QUESTION}]})
        return httpx.Response(200, json={"choices": [{"message": {"content": content}}]})

    monkeypatch.setattr("app.studio_model.httpx.AsyncClient",
                        lambda **kwargs: real_client(transport=httpx.MockTransport(respond), **kwargs))
    assert generate([PUBLIC], {"model": "qwen"}) == ([{**PUBLIC, "question": QUESTION}], "external", "finance-model")


def test_model_timeout_and_empty_source(monkeypatch):
    async def stalled(*_):
        await asyncio.Event().wait()

    monkeypatch.setattr("app.finance_questions.select_json", stalled)
    monkeypatch.setattr("app.finance_questions.MODEL_TIMEOUT", 0.01)
    assert generate([PUBLIC], {"model": "qwen"})[1:] == ("editorial", None)
    assert generate([], {"model": "qwen"}) == ([], "editorial", None)


COUPON = "于2027年到期的基础建设零售债券系列的第四个付息日息率"
AUCTION = "5年期人民币特区政府机构债券透过重开进行投标的结果"
PAYMENTS = "Federal Reserve Board allows banks to use intermediaries for the FedNow® Service"


@pytest.mark.parametrize(("title", "wrong", "anchor"), [
    (COUPON, "公司是否有披露于2027年到期的基础建设零售债券系列的第四个付息日息率？", "利息收入"),
    (AUCTION, "公司是否在财报中披露了政府债券投标结果的影响？", "政府债券持仓"),
    (AUCTION, "公司本次中标的政府债券账面金额是多少？", "政府债券持仓"),
    (PAYMENTS, "公司参与美联储FedNow服务给支付收入带来了哪些影响？", "支付服务收入"),
    (PAYMENTS, "公司接入FedNow后的支付服务收入是多少？", "支付服务收入"),
    (AUCTION, "根据债券投资持仓，投资者是否应该买入这只债券？", "政府债券持仓"),
])
def test_official_announcements_cannot_stand_in_for_company_disclosures(monkeypatch, title, wrong, anchor):
    async def answer(*_):
        return {"items": [{"index": 0, "question": wrong}]}

    monkeypatch.setattr("app.finance_questions.select_json", answer)
    story = {**PUBLIC, "title": title}
    items, engine, model = generate([story], {"model": "qwen"})
    assert (engine, model) == ("editorial", None)
    assert anchor in items[0]["question"]
    assert {k: items[0][k] for k in story} == story


def test_supported_evidence_question_retains_model_provenance(monkeypatch):
    question = "若公司持有政府债券，能从投资附注的哪一项核实账面金额？"

    async def answer(*_):
        return {"items": [{"index": 0, "question": question}]}

    monkeypatch.setattr("app.finance_questions.select_json", answer)
    story = {**PUBLIC, "title": AUCTION}
    assert generate([story], {"model": "qwen"}) == ([{**story, "question": question}], "ollama", "qwen")


def test_repeated_public_bond_auctions_keep_distinct_company_questions():
    stories = [{**PUBLIC, "title": title} for title in
               (AUCTION, "US Treasury auction results", "Government bond tender results")]
    items, engine, model = generate(stories)
    assert (engine, model) == ("editorial", None)
    assert len({item["question"] for item in items}) == 3
    assert all("政府债券" in item["question"] for item in items)


def test_corporate_bond_headline_does_not_imply_government_holdings():
    items, _, _ = generate([{**PUBLIC, "title": "Company announces corporate bond coupon"}])
    assert "政府债券" not in items[0]["question"]
