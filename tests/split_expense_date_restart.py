"""Check a dated expense across two real FastAPI processes using one temporary SQLite file."""

import json
import os
import socket
import subprocess
import sys
import tempfile
import time
from contextlib import contextmanager
from http.cookiejar import CookieJar
from pathlib import Path
from urllib.request import HTTPCookieProcessor, Request, build_opener
from uuid import uuid4


@contextmanager
def serving(port, database, opener):
    process = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "--factory", "app.main:create_app",
         "--host", "127.0.0.1", "--port", str(port), "--lifespan", "off", "--log-level", "warning"],
        env={**os.environ, "DATABASE_PATH": str(database), "OLLAMA_MODEL": ""},
    )
    try:
        for _ in range(100):
            if process.poll() is not None:
                raise RuntimeError("Test service exited before startup.")
            try:
                with opener.open(f"http://127.0.0.1:{port}/studio/splitagent.html", timeout=1):
                    break
            except OSError:
                time.sleep(0.1)
        else:
            raise TimeoutError("Timed out starting test service.")
        yield
    finally:
        process.terminate()
        process.wait(timeout=10)


def main():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    opener = build_opener(HTTPCookieProcessor(CookieJar()))

    def api(route, body=None):
        request = Request(f"http://127.0.0.1:{port}/api/studio/{route}",
                          data=json.dumps(body).encode() if body is not None else None,
                          headers={"Content-Type": "application/json"})
        with opener.open(request, timeout=10) as response:
            return json.load(response)

    with tempfile.TemporaryDirectory() as folder:
        database = Path(folder) / "date.sqlite"
        with serving(port, database, opener):
            api("session?roster=personal", {})
            payer = api("members", {"name": "A"})["id"]
            data = {"description": "Backdated meal", "amount": "24.68", "currency": "AUD",
                    "payer": payer, "people": [payer], "expense_date": "2024-02-29"}
            bill = api("entries", {"id": str(uuid4()), "data": data})
        with serving(port, database, opener):
            [stored] = api("entries")
        assert stored["expense_date"] == "2024-02-29"
        assert all(stored[key] == bill[key] for key in ("id", "amount", "created", "version"))
        print("PASS two independent FastAPI processes reopened the temporary SQLite bill with its original date, timestamp, amount and version.")


if __name__ == "__main__":
    main()
