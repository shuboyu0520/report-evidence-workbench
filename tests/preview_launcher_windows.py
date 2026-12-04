"""Exercise delivered Windows CMDs in a temporary directory and on private ports."""

import argparse
import functools
import hashlib
import json
import os
import shutil
import socket
import subprocess
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import ProxyHandler, build_opener
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
NAMES = {"finance": "打开财报工作台.cmd", "split": "打开分账账本.cmd"}
TEST_HOOK = '''
import os
def qa_browser(url):
    Path(os.environ["QA_BROWSER_OPEN"]).write_text(url, encoding="utf-8")
    return True
def qa_serve(self):
    self.timeout = 0.1
    while not Path(os.environ["QA_PREVIEW_STOP"]).exists():
        self.handle_request()
webbrowser.open = qa_browser
ThreadingHTTPServer.serve_forever = qa_serve
'''


def checksum(file):
    return hashlib.sha256(file.read_bytes()).hexdigest()


class ExclusiveOther(ThreadingHTTPServer):
    allow_reuse_address = False

    def server_bind(self):
        self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def instrument(source, work, port):
    assert port not in (18764, 18765)
    code = source.read_text(encoding="utf-8")
    assert code.count("PORT = 18764") == 1
    code = code.replace("PORT = 18764", f"PORT = {port}")
    marker = 'if __name__ == "__main__":'
    assert code.count(marker) == 1
    (work / "preview.py").write_text(code.replace(marker, TEST_HOOK + "\n" + marker), encoding="utf-8")


class PreviewCheck:
    def __init__(self, work):
        self.work = work
        self.processes = []

    def launch(self, product):
        launch_id = uuid4().hex
        signal = self.work / f"browser-{launch_id}.txt"
        stop = self.work / f"stop-{launch_id}"
        env = {**os.environ, "QA_BROWSER_OPEN": str(signal), "QA_PREVIEW_STOP": str(stop),
               "PYTHONIOENCODING": "utf-8"}
        proc = subprocess.Popen(
            [os.environ["COMSPEC"], "/d", "/c", NAMES[product]], cwd=self.work,
            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
            env=env, creationflags=subprocess.CREATE_NO_WINDOW,
        )
        self.processes.append((proc, stop))
        for _ in range(150):
            if signal.exists() or proc.poll() is not None:
                break
            time.sleep(0.05)
        time.sleep(0.2)
        url = signal.read_text(encoding="utf-8") if signal.exists() else ""
        return proc, stop, {"opened": url, "newServer": proc.poll() is None}

    @staticmethod
    def end(proc, stop, item):
        stop.touch()
        output = proc.communicate(timeout=12)[0].decode("utf-8", "replace")
        item["exit"] = proc.returncode
        item["message"] = output.splitlines()[:3]
        return item

    def collision(self, product):
        proc, stop, result = self.launch(product)
        if result["opened"]:
            network = build_opener(ProxyHandler({}))
            try:
                with network.open(result["opened"], timeout=3) as response:
                    result["openedHTTP"] = response.status
                    result["openedWrongDocument"] = b"Incomplete older local copy" in response.read(4096)
            except HTTPError as error:
                result["openedHTTP"] = error.code
                error.close()
        return self.end(proc, stop, result)

    def close(self):
        for proc, stop in self.processes:
            if proc.poll() is None:
                stop.touch()
                proc.communicate(timeout=12)


def collisions(bundle, work, source, qa, server_type):
    root = work / server_type.__name__
    root.mkdir()
    handler = functools.partial(SimpleHTTPRequestHandler, directory=str(root))
    cases = {}
    with server_type(("127.0.0.1", 0), handler) as other:
        thread = threading.Thread(target=other.serve_forever, daemon=True)
        thread.start()
        try:
            instrument(source, work, other.server_port)
            cases["unrelated"] = qa.collision("finance")
            shutil.copyfile(bundle / "docs/studio-sw.js", root / "studio-sw.js")
            (root / "splitagent.html").write_text("<title>Incomplete older local copy</title>", encoding="ascii")
            cases["incompleteWithSameWorker"] = qa.collision("split")
            shutil.copyfile(bundle / "docs/splitagent.html", root / "splitagent.html")
            cases["missingScripts"] = qa.collision("split")
        finally:
            other.shutdown()
            thread.join(timeout=5)
    return cases


def simultaneous_starts(source, work, qa, products):
    port = free_port()
    instrument(source, work, port)
    with ThreadPoolExecutor(max_workers=len(products)) as pool:
        started = list(pool.map(qa.launch, products))
    assert sum(item["newServer"] for _, _, item in started) == 1, products
    entry = {"finance": "evidence-review.html", "split": "splitagent.html"}
    for product, child in zip(products, started):
        result = qa.end(*child)
        assert result["opened"] == f"http://127.0.0.1:{port}/{entry[product]}", result
        assert result["exit"] == 0, result
    return {"products": products, "distinctServers": 1, "correctPages": len(started)}


def run():
    parser = argparse.ArgumentParser()
    parser.add_argument("bundle", type=Path)
    parser.add_argument("--baseline", action="store_true")
    parser.add_argument("--result", type=Path)
    args = parser.parse_args()
    if os.name != "nt":
        raise SystemExit("This check invokes Windows cmd launchers.")
    bundle = args.bundle.resolve()
    delivered = bundle / "preview.py"
    source = delivered if args.baseline else ROOT / "preview.py"
    launcher_root = bundle if args.baseline else ROOT
    out = {"baseline": args.baseline, "source": checksum(source), "deliveredSource": checksum(delivered),
           "launchers": {k: checksum(launcher_root / v) for k, v in NAMES.items()}}
    with tempfile.TemporaryDirectory() as temp:
        work = Path(temp)
        shutil.copytree(bundle / "docs", work / "docs")
        for name in NAMES.values():
            shutil.copyfile(launcher_root / name, work / name)
        qa = PreviewCheck(work)
        try:
            instrument(source, work, free_port())
            first = qa.launch("finance")
            again = qa.launch("split")
            cold_url = first[2]["opened"]
            reopen_url = again[2]["opened"]
            assert cold_url.endswith("/evidence-review.html") and reopen_url.endswith("/splitagent.html")
            out["pages"] = json.loads(subprocess.check_output(
                ["node", str(ROOT / "tests/preview_launcher_pages.cjs"), cold_url, reopen_url], encoding="utf-8",
            ))
            out["reopened"] = qa.end(*again)
            out["cold"] = qa.end(*first)
            old_port = free_port()
            instrument(delivered, work, old_port)
            old = qa.launch("split")
            assert old[2]["opened"].endswith("/splitagent.html")
            instrument(source, work, old_port)
            out["reopeningOlderLauncher"] = qa.end(*qa.launch("finance"))
            qa.end(*old)
            for kind in (ThreadingHTTPServer, ExclusiveOther):
                out[kind.__name__] = collisions(bundle, work, source, qa, kind)
            if not args.baseline:
                out["simultaneous"] = [
                    simultaneous_starts(source, work, qa, products)
                    for products in (("finance", "split"), ("split", "split"), ("split", "finance", "split", "finance"))
                ]
        finally:
            qa.close()
    if not args.baseline:
        for result in (out["reopened"], out["reopeningOlderLauncher"]):
            assert result["opened"] and not result["newServer"] and result["exit"] == 0, result
        for kind in ("ThreadingHTTPServer", "ExclusiveOther"):
            for result in out[kind].values():
                assert not result["opened"] and not result["newServer"], result
                assert any("端口" in msg for msg in result["message"]), result
                assert result["exit"] == 1, result
        assert out["cold"]["exit"] == 0
    if args.result:
        args.result.write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(out, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    run()
