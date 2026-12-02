#!/usr/bin/env python3
"""Local dev server with clean /day1, /day2 route fallback to index.html."""

from __future__ import annotations

import functools
import http.server
import socketserver
from pathlib import Path
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parent.parent


class CodexHandler(http.server.SimpleHTTPRequestHandler):
    def do_GET(self) -> None:
        rel = unquote(self.path.split("?", 1)[0]).lstrip("/")
        target = ROOT / rel
        if rel and not target.exists() and "." not in Path(rel).name:
            self.path = "/index.html"
        super().do_GET()


if __name__ == "__main__":
    handler = functools.partial(CodexHandler, directory=str(ROOT))
    socketserver.TCPServer.allow_reuse_address = True
    with socketserver.TCPServer(("127.0.0.1", 4173), handler) as httpd:
        print("Serving Codex on http://127.0.0.1:4173/")
        httpd.serve_forever()
