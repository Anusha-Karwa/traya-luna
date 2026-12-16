"""Local GPT server for the Traya dashboard.

Run with OPENAI_API_KEY set, then open http://127.0.0.1:8000/.
The key stays on the server and is never sent to the browser.
"""
import json
import os
import time
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
APP = ROOT / "app"
MODEL = os.environ.get("OPENAI_MODEL", "gpt-6.3-astra")


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(APP), **kwargs)

    def do_POST(self):
        if self.path != "/api/audit":
            self.send_error(404)
            return
        try:
            started = time.perf_counter()
            length = int(self.headers.get("Content-Length", "0"))
            payload = json.loads(self.rfile.read(length))
            prompt = payload.get("input", "")
            key = os.environ.get("OPENAI_API_KEY")
            if not key:
                self.reply(503, {"error": "OPENAI_API_KEY is not set", "code": "missing_api_key"})
                return
            body = json.dumps({"model": MODEL, "input": prompt, "max_output_tokens": 12000}).encode()
            upstream_started = time.perf_counter()
            req = urllib.request.Request(
                "https://api.openai.com/v1/responses",
                data=body,
                headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=300) as response:
                result = json.loads(response.read())
            upstream_ms = round((time.perf_counter() - upstream_started) * 1000)
            text = result.get("output_text", "")
            if not text:
                text = "".join(
                    part.get("text", "")
                    for item in result.get("output", [])
                    for part in item.get("content", [])
                    if part.get("type") == "output_text"
                )
            self.reply(200, {"text": text, "model": MODEL, "timing": {
                "request_ms": round((time.perf_counter() - started) * 1000),
                "upstream_ms": upstream_ms,
                "input_chars": len(prompt),
                "output_chars": len(text),
            }})
        except Exception as exc:
            self.reply(500, {"error": str(exc)})

    def do_GET(self):
        if self.path == "/api/status":
            self.reply(200, {"configured": bool(os.environ.get("OPENAI_API_KEY")), "model": MODEL})
            return
        super().do_GET()

    def reply(self, status, payload):
        data = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8000"))
    print(f"Dashboard: http://127.0.0.1:{port}/")
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()

