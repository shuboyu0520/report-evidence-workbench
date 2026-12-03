from fastapi.testclient import TestClient

from app.main import create_app


def test_clarification_keeps_uncertain_period_and_scope_visible(tmp_path):
    client = TestClient(create_app(tmp_path / "rules.db", {"model": ""}))
    response = client.post("/reports/clarify", json={"question": "营收多少", "company": "AMD"})
    assert response.status_code == 200
    suggestion = response.json()
    assert suggestion["engine"] == "rules"
    assert "AMD" in suggestion["question"]
    assert any("财年" in item for item in suggestion["missing"])
    assert any("分部" in item for item in suggestion["missing"])


def test_clarification_rejects_period_invented_by_model(tmp_path, monkeypatch):
    client = TestClient(create_app(tmp_path / "model.db", {"model": "test"}))

    async def rewrite(config, system, data, events):
        assert data["question"] == "集团营收多少"
        return {"question": "AMD 2025 财年集团营收是多少？", "missing": []}

    monkeypatch.setattr("app.question_assistant.select_json", rewrite)
    result = client.post("/reports/clarify", json={"question": "集团营收多少", "company": "AMD"}).json()
    assert result["engine"] == "rules"
    assert "2025" not in result["question"]
