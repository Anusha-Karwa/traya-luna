"""Local GPT server for the Traya dashboard.

Run with OPENAI_API_KEY set, then open http://127.0.0.1:8000/.
The key stays on the server and is never sent to the browser.
"""
import json
import os
import time
import urllib.request
from urllib.parse import parse_qs, urlparse
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
APP = ROOT / "app"
MODEL = os.environ.get("OPENAI_MODEL", "gpt-6.3-astra")
GEMINI_MODEL = os.environ.get("GEMINI_MODEL", "gemini-flash-latest")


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
            gemini_key = os.environ.get("GEMINI_API_KEY")
            if gemini_key:
                body = json.dumps({"contents": [{"parts": [{"text": prompt}]}], "generationConfig": {"maxOutputTokens": 12000}}).encode()
                url = f"https://generativelanguage.googleapis.com/v1beta/models/{GEMINI_MODEL}:generateContent?key={gemini_key}"
                req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"}, method="POST")
                upstream_started = time.perf_counter()
                with urllib.request.urlopen(req, timeout=300) as response:
                    result = json.loads(response.read())
                upstream_ms = round((time.perf_counter() - upstream_started) * 1000)
                text = "".join(part.get("text", "") for item in result.get("candidates", []) for part in item.get("content", {}).get("parts", []) if part.get("text"))
                if not text:
                    raise RuntimeError(result.get("error", {}).get("message", "Gemini returned no text"))
                self.reply(200, {"text": text, "model": GEMINI_MODEL, "provider": "gemini", "timing": {"request_ms": round((time.perf_counter() - started) * 1000), "upstream_ms": upstream_ms, "input_chars": len(prompt), "output_chars": len(text)}})
                return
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
            self.reply(200, {"text": text, "model": MODEL, "provider": "openai", "timing": {
                "request_ms": round((time.perf_counter() - started) * 1000),
                "upstream_ms": upstream_ms,
                "input_chars": len(prompt),
                "output_chars": len(text),
            }})
        except Exception as exc:
            self.reply(500, {"error": str(exc)})

    def do_GET(self):
        if self.path.startswith("/api/sheets/export"):
            try:
                query = parse_qs(urlparse(self.path).query)
                sheet_id = query.get("spreadsheetId", [""])[0]
                if not sheet_id or not all(c.isalnum() or c in "-_" for c in sheet_id):
                    self.reply(400, {"error": "Invalid spreadsheet ID"})
                    return
                url = f"https://docs.google.com/spreadsheets/d/{sheet_id}/export?format=xlsx"
                with urllib.request.urlopen(url, timeout=60) as response:
                    data = response.read()
                self.binary_reply(200, data, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
            except Exception as exc:
                self.reply(502, {"error": f"Could not read public Google Sheet: {exc}"})
            return
        if self.path == "/api/status":
            gemini = bool(os.environ.get("GEMINI_API_KEY"))
            self.reply(200, {"configured": gemini or bool(os.environ.get("OPENAI_API_KEY")), "provider": "gemini" if gemini else ("openai" if os.environ.get("OPENAI_API_KEY") else None), "model": GEMINI_MODEL if gemini else MODEL})
            return
        super().do_GET()

    def reply(self, status, payload):
        data = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def binary_reply(self, status, data, content_type):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8000"))
    print(f"Dashboard: http://127.0.0.1:{port}/")
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
