#!/usr/bin/env python3
"""Static server for the app and the data editor.

Python's http.server sends `Last-Modified` and answers conditional requests with
304, so an edited app.js or editor.css keeps being served from the browser cache
and the page silently runs stale code. That is confusing during development.

This server disables caching for text assets (html/js/css) while still letting
images be cached, since those are large and rarely change.

    python serve.py [port]        # default 8000
"""
from __future__ import annotations

import functools
import gzip
import http.server
import json
import os
import socketserver
import sys
import urllib.parse
import urllib.request

NO_CACHE_EXT = {".html", ".js", ".mjs", ".css", ".json"}


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self) -> None:
        path = self.path.split("?")[0].lower()
        ext = os.path.splitext(path)[1]
        if ext in NO_CACHE_EXT:
            self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
            self.send_header("Pragma", "no-cache")
            self.send_header("Expires", "0")
        super().end_headers()

    def do_GET(self):
        parsed = urllib.parse.urlsplit(self.path)
        if parsed.path == "/api/leaderboard":
            self._proxy_leaderboard(parsed.query)
            return
        return super().do_GET()

    def _proxy_leaderboard(self, query_str: str) -> None:
        qs = urllib.parse.parse_qs(query_str)
        action = (qs.get("action") or ["actInfo"])[0]
        lang = "ja_JP" if (qs.get("lang") or ["en"])[0] == "ja_JP" else "en"
        if action == "actInfo":
            url = "https://community-en.sl916.com/community/discord/ranking/actInfo"
            payload = {}
        elif action == "list":
            url = "https://community-en.sl916.com/community/discord/ranking/list"
            try:
                payload = {
                    "activityId": int((qs.get("activityId") or [""])[0]),
                    "bossId": int((qs.get("bossId") or [""])[0]),
                    "rankType": int((qs.get("rankType") or [""])[0]),
                }
            except ValueError:
                self.send_response(400)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"error":"invalid_params"}')
                return
        else:
            self.send_response(400)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(b'{"error":"unknown_action"}')
            return
        try:
            req = urllib.request.Request(
                url,
                data=json.dumps(payload).encode("utf-8"),
                headers={"Content-Type": "application/json", "lang": lang, "Accept-Encoding": "gzip"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=15) as resp:
                raw = resp.read()
                if resp.headers.get("Content-Encoding") == "gzip" or raw[:2] == b"\x1f\x8b":
                    raw = gzip.decompress(raw)
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            self.wfile.write(raw)
        except Exception as exc:
            self.send_response(502)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.end_headers()
            self.wfile.write(json.dumps({"error": "leaderboard_unavailable", "detail": str(exc)}).encode("utf-8"))

    def send_head(self):
        # Strip the query string so a cache-busting ?v= still resolves to a file.
        raw_path, sep, query = self.path.partition("?")
        spa_prefixes = (
            "/timeline",
            "/suitcase",
            "/summon",
            "/planner",
            "/infobook",
            "/rotations",
            "/tierlist",
            "/leaderboard",
        )
        stripped = raw_path.rstrip("/")
        is_spa = any(stripped == p or stripped.startswith(p + "/") for p in spa_prefixes)
        if raw_path.endswith("/") and is_spa:
            target = stripped + (f"?{query}" if sep else "")
            self.send_response(301)
            self.send_header("Location", target)
            self.end_headers()
            return None
        self.path = raw_path
        # `/sim` and SPA board routes are handled by the Cloudflare Worker in production
        # (see worker.js / wrangler.jsonc). Locally `serve.py` has no Worker runtime,
        # so serve the shell and let app.js read the path / query string itself.
        if stripped == "/sim" or is_spa:
            self.path = "/index.html"
        return super().send_head()

    def log_message(self, fmt: str, *args) -> None:
        # Keep the console readable: only report problems.
        status = args[1] if len(args) > 1 else ""
        if str(status).startswith(("4", "5")):
            super().log_message(fmt, *args)


def main() -> int:
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    root = os.path.dirname(os.path.abspath(__file__))
    handler = functools.partial(Handler, directory=root)

    # The page fires ~28 requests at once. Plain `TCPServer` serves them one at a
    # time with a 5-connection accept backlog, so the rest are refused
    # (ERR_CONNECTION_REFUSED) and a random data file silently never arrives --
    # which showed up as an empty Glossary/Psychubes tab. Serve each request on
    # its own thread with a wide backlog instead.
    class ThreadingServer(socketserver.ThreadingMixIn, socketserver.TCPServer):
        allow_reuse_address = True
        daemon_threads = True
        request_queue_size = 128

    with ThreadingServer(("127.0.0.1", port), handler) as httpd:
        print(f"Serving {root}")
        print(f"  app    http://127.0.0.1:{port}/index.html")
        print(f"  editor http://127.0.0.1:{port}/editor/index.html")
        print(f"  share  http://127.0.0.1:{port}/sim?t=308601-3-60-5-1527,305601-3-60&lang=en")
        print("Text assets are served no-store, so edits show up on a plain reload.")
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\nStopped.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
