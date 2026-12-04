"""Run the two public apps locally, with a stable origin for the device ledger."""

import argparse
import functools
import os
import socket
import sys
import webbrowser
from http.client import HTTPException
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.request import HTTPRedirectHandler, ProxyHandler, build_opener

SITE = Path(__file__).resolve().parent / "docs"
PORT = 18764
PAGES = {"finance": "evidence-review.html", "split": "splitagent.html"}
APP_SCRIPTS = {"finance": "studio/financial-workbench.js", "split": "studio/split.js"}


class LocalPreviewServer(ThreadingHTTPServer):
    # On Windows SO_REUSEADDR would let two processes listen on the ledger's origin.
    allow_reuse_address = os.name != "nt"

    def server_bind(self):
        if os.name == "nt":
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


class NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def serves_product(origin, files):
    # Older launchers have no identity endpoint. Check their actual public response.
    opener = build_opener(ProxyHandler({}), NoRedirects())
    for name in files:
        try:
            expected = (SITE / name).read_bytes()
            with opener.open(f"{origin}/{name}", timeout=2) as response:
                if response.status != 200 or response.read(len(expected) + 1) != expected:
                    return False
        except (OSError, HTTPException):
            return False
    return True


class PublicFiles(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".mjs": "text/javascript", ".wasm": "application/wasm"}

    def list_directory(self, path):
        self.send_error(404)

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("product", choices=PAGES, nargs="?", default="finance")
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()
    origin = f"http://127.0.0.1:{PORT}"
    url = f"{origin}/{PAGES[args.product]}"
    files = (PAGES[args.product], "studio-sw.js", "studio/common.js", APP_SCRIPTS[args.product])
    if not all((SITE / name).is_file() for name in files):
        sys.exit("The docs folder is missing. Keep the application files together.")
    try:
        server = LocalPreviewServer(("127.0.0.1", PORT), functools.partial(PublicFiles, directory=str(SITE)))
    except OSError:
        if not serves_product(origin, files):
            sys.exit(f"无法启动：本机端口 {PORT} 已被占用或不可用。请关闭占用此端口的程序或旧预览窗口，再重试。")
        if not args.no_browser:
            webbrowser.open(url)
        return

    with server:
        print(f"Preview: {url}\nClose this window to stop the preview.", flush=True)
        if not args.no_browser:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
