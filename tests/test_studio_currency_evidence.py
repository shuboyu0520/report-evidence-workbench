from fastapi.testclient import TestClient

from app.main import create_app


def test_model_currency_is_grounded_in_the_original_sentence(tmp_path, monkeypatch):
    calls = []

    async def fake_model(config, prompt, payload, events):
        calls.append(payload["text"])
        return {"description": "晚餐", "amount": "999", "currency": "AUD", "payer": 11,
                "people": [11, 12, 13], "blocked": False}

    monkeypatch.setattr("app.studio.select_json", fake_model)
    client = TestClient(create_app(tmp_path / "currency.db", {"model": "fixture", "ollama_url": ""}))
    client.post("/api/studio/session?roster=example").raise_for_status()

    for source in ["¥120", "$120", "JPY ¥120", "HKD 120元", "EUR 120", "AUD 120 和 USD 120"]:
        reply = client.post("/api/studio/drafts/parse", json={"text": f"小林垫付晚餐 {source}，全组平摊"}).json()
        assert reply["data"]["currency"] == ""
        assert reply["note"]
    assert not calls

    result = client.post("/api/studio/drafts/parse", json={"text": "小林垫付120元晚餐，全组平摊"}).json()
    assert (result["data"]["currency"], result["data"]["amount"]) == ("CNY", "120")
    assert len(calls) == 1
    assert client.get("/api/studio/entries").json() == []


def test_empty_roster_and_model_suggestions_never_create_members(tmp_path, monkeypatch):
    seen = []

    async def fixture_model(config, prompt, payload, events):
        seen.append(payload["members"])
        return {"description": "晚餐", "amount": "120", "currency": "CNY", "payer": 11,
                "people": [11, 12, 13], "blocked": False}

    monkeypatch.setattr("app.studio.select_json", fixture_model)
    client = TestClient(create_app(tmp_path / "roster.db", {"model": "fixture", "ollama_url": ""}))
    for session in (False, True):
        if session:
            assert client.post("/api/studio/session").json()["members"] == {}
        draft = client.post("/api/studio/drafts/parse", json={"text": "晚餐共120元，全组平摊"}).json()["data"]
        assert draft["payer"] is None
        assert draft["people"] == []
    assert seen == [{}, {}]
    assert client.get("/api/studio/entries").json() == []
