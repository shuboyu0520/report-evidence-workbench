import hashlib
import json
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

from fastapi.testclient import TestClient

from app.main import create_app
from app.studio import COOKIE


def test_migrate_old_expense_and_scope_status_transitions(tmp_path):
    db = tmp_path / "old.sqlite"
    token, uid = "1" * 64, str(uuid4())
    scope = hashlib.sha256(token.encode()).hexdigest()
    old = {"description": "old fare", "currency":"CNY", "amount":"10.01", "payer":11, "people":[11,12]}
    with sqlite3.connect(db) as con:
        con.executescript("""
          CREATE TABLE studio_sessions (scope TEXT PRIMARY KEY);
          CREATE TABLE studio_expenses (scope TEXT,id TEXT,document TEXT,created TEXT,PRIMARY KEY(scope,id));
        """)
        con.execute("INSERT INTO studio_sessions VALUES (?)", (scope,))
        con.execute("INSERT INTO studio_expenses VALUES (?,?,?,?)", (scope, uid, json.dumps(old), "2026-12-04"))
    app = create_app(db, {"model":"", "ollama_url":""})
    client = TestClient(app)
    client.cookies.set(COOKIE, token)
    base = f"/api/studio/entries/{uid}"
    original = client.get("/api/studio/entries").json()[0]
    assert original == {**old,"id":uid,"created":"2026-12-04","version":1}
    other = TestClient(app)
    other.post("/api/studio/session?roster=personal")
    assert other.put(base + "/status", json={"version":1,"action":"void"}).status_code == 404
    with ThreadPoolExecutor(max_workers=2) as pool:
        def submit(_):
            test = TestClient(app)
            test.cookies.set(COOKIE,token)
            return test.put(base + "/status",json={"version":1,"action":"void"}).json()
        first,second = pool.map(submit, range(2))
    assert first == second and len(first["statusHistory"]) == 1 and first["version"] == 2
    assert client.get("/api/studio/entries").json() == []
    assert client.get("/api/studio/entries?include_voided=true").json() == [first]
    assert client.put(base,json={"version":2,"data":old}).status_code == 409
    restored = client.put(base+"/status",json={"version":2,"action":"restore"}).json()
    assert restored["version"] == 3 and len(restored["statusHistory"]) == 2
    assert client.put(base+"/status",json={"version":1,"action":"void"}).status_code == 409
    edited = client.put(base,json={"version":3,"data":{**old,"amount":"12.34"}}).json()
    assert edited["version"] == 4 and edited["statusHistory"] == restored["statusHistory"]
    with sqlite3.connect(db) as con:
        assert con.execute("SELECT count(*) FROM studio_expenses").fetchone()[0] == 1
