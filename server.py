"""Runs the Traya dashboard on your computer, with GPT through OpenAI or OpenRouter.

    OPENAI_API_KEY=... python3 server.py          (OpenAI directly)
    OPENROUTER_API_KEY=... python3 server.py      (through OpenRouter)
    then open http://127.0.0.1:8000/

With both keys set, OpenAI is used; set LLM_PROVIDER=openrouter to choose OpenRouter.

The page is app/index.html, the same file published as the claude.ai artifact.
local/claude-shim.js is loaded in front of it and stands in for the artifact runtime:
audits go to OPENAI_MODEL (default gpt-5.6-luna) or OPENROUTER_MODEL (default openai/gpt-5.6-luna), and calls, rules and
reports are saved as JSON files in data/ (gitignored: they hold customer data).
The API key stays on this server and is never sent to the browser.
"""
import json
import os
import re
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parent
APP = ROOT / "app"
SHIM = ROOT / "local" / "claude-shim.js"
DATA = Path(os.environ.get("TRAYA_DATA_DIR", ROOT / "data"))
def provider():
    """openai or openrouter, read at each request so a key set after start is picked up on restart only."""
    choice = os.environ.get("LLM_PROVIDER", "").strip().lower()
    if choice in ("openai", "openrouter"):
        return choice
    return "openai" if os.environ.get("OPENAI_API_KEY") else "openrouter"
PROVIDER = provider()
if PROVIDER == "openai":
    MODEL = os.environ.get("OPENAI_MODEL", "gpt-5.6-luna")
    API_URL, KEY_VAR, NAME = "https://api.openai.com/v1/chat/completions", "OPENAI_API_KEY", "OpenAI"
else:
    MODEL = os.environ.get("OPENROUTER_MODEL", "openai/gpt-5.6-luna")
    API_URL, KEY_VAR, NAME = "https://openrouter.ai/api/v1/chat/completions", "OPENROUTER_API_KEY", "OpenRouter"
MAX_TOKENS = int(os.environ.get("LLM_MAX_TOKENS", os.environ.get("OPENROUTER_MAX_TOKENS", "40000")))
# How much the model thinks before answering: none, minimal, low, medium, high or xhigh.
# Without it the model answers straight away, which is much weaker on a 99-check rubric.
REASONING = os.environ.get("LLM_REASONING", os.environ.get("OPENROUTER_REASONING", "medium")).strip().lower()
SEGMENT = re.compile(r"^[A-Za-z0-9_.\-]{1,200}$")
LOCK = threading.Lock()

# The framework comes from a Google Sheet shared as "Anyone with the link can view".
# Its link is kept out of the repository: put it in framework_sheet.txt (gitignored)
# or in the TRAYA_FRAMEWORK_SHEET environment variable.
SHEET_FILE = ROOT / "framework_sheet.txt"
BUILT = DATA / "framework"  # prompt.txt and rubric.json built from the sheet
REFRESH_EVERY = 30  # seconds: reloading the page fetches the sheet again after this
FRAMEWORK = {"source": "repository copy", "at": None, "error": None, "checked": 0.0}
FW_LOCK = threading.Lock()

# CRM notes for the audited calls, kept on this computer only (they hold customer data):
# put the CRM Excel sheet in data/crm/ (or name it in TRAYA_CRM_FILE). Each row is matched to an uploaded
# transcript by its Convin call ID (the number at the end of the transcript's file name).
# Only the coach's CRM notes go to the audit; scores, links and IDs in the sheet never do.
CRM_DIR = DATA / "crm"
CRM_COLS = {"call": "convin call id", "coach": "coach", "type": "type of call", "duration": "convin duration",
            "visit": "store-visit comment", "summary": "crm case summary", "other": "other recent comments"}
CRM_CACHE = {"key": None, "rows": {}, "file": "", "error": ""}

def read_xlsx(path):
    """Rows of the first sheet of an .xlsx, as lists of strings (standard library only)."""
    import zipfile
    import xml.etree.ElementTree as ET
    ns = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
    with zipfile.ZipFile(path) as z:
        shared = []
        if "xl/sharedStrings.xml" in z.namelist():
            for si in ET.fromstring(z.read("xl/sharedStrings.xml")).findall("m:si", ns):
                shared.append("".join(t.text or "" for t in si.iter("{%s}t" % ns["m"])))
        wb = ET.fromstring(z.read("xl/workbook.xml"))
        rels = ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))
        first = wb.find("m:sheets/m:sheet", ns).get("{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id")
        target = next(r.get("Target") for r in rels if r.get("Id") == first).lstrip("/")
        sheet = ET.fromstring(z.read(target if target.startswith("xl/") else "xl/" + target))
    rows = []
    for row in sheet.iter("{%s}row" % ns["m"]):
        cells = {}
        for c in row.findall("m:c", ns):
            col = 0
            for ch in re.match(r"[A-Z]+", c.get("r")).group(0):
                col = col * 26 + ord(ch) - 64
            v = c.find("m:v", ns)
            if c.get("t") == "s" and v is not None:
                val = shared[int(v.text)]
            elif c.get("t") == "inlineStr":
                val = "".join(t.text or "" for t in c.iter("{%s}t" % ns["m"]))
            else:
                val = v.text if v is not None else ""
            cells[col - 1] = (val or "").strip()
        if cells:
            rows.append([cells.get(i, "") for i in range(max(cells) + 1)])
    return rows

def crm_notes():
    """{convin call id: notes} from the CRM sheet, re-read when the file changes."""
    env = os.environ.get("TRAYA_CRM_FILE", "").strip()
    files = [Path(env)] if env else sorted(CRM_DIR.glob("*.xlsx"), key=lambda f: f.stat().st_mtime, reverse=True) if CRM_DIR.exists() else []
    files = [f for f in files if f.exists() and not f.name.startswith("~$")]
    if not files:
        CRM_CACHE.update(key=None, rows={}, file="", error="")
        return CRM_CACHE
    f = files[0]
    key = (str(f), f.stat().st_mtime)
    if CRM_CACHE["key"] == key:
        return CRM_CACHE
    try:
        rows = read_xlsx(f)
        head = [h.lower() for h in rows[0]]
        idx = {k: next((i for i, h in enumerate(head) if h.startswith(name)), None) for k, name in CRM_COLS.items()}
        if idx["call"] is None:
            raise ValueError("no 'Convin call ID' column")
        out = {}
        for r in rows[1:]:
            get = lambda k: r[idx[k]] if idx[k] is not None and idx[k] < len(r) else ""
            cid = re.sub(r"\.0$", "", get("call"))
            if cid.isdigit():
                out[cid] = {k: get(k) for k in CRM_COLS if k != "call"}
        CRM_CACHE.update(key=key, rows=out, file=f.name, error="")
    except Exception as e:  # a bad sheet must not stop the dashboard
        CRM_CACHE.update(key=key, rows={}, file=f.name, error=str(e))
    return CRM_CACHE


def db_path(parts):
    """Maps collection/doc/... to data/collection/doc.json, refusing anything else."""
    if not parts or not all(SEGMENT.match(p) and p not in (".", "..") for p in parts):
        raise ValueError("Invalid database path")
    return DATA.joinpath(*parts)


def seed_calibration_rules():
    """Copies the repository's calibration rules into a new data/ folder.

    The claude.ai version kept its CAL rules in its own database; calibration/calibration_rules.json
    is the export of those rules. Without them the prompt goes out with no calibration rules and
    the audits differ from the claude.ai results. Rules already in data/cal are never overwritten.
    """
    source = ROOT / "calibration" / "calibration_rules.json"
    target = DATA / "cal"
    if not source.exists():
        return 0
    added = 0
    for rule in json.loads(source.read_text(encoding="utf-8")):
        rid = rule.get("id", "")
        if not SEGMENT.match(rid):
            continue
        file = target / f"{rid}.json"
        if not file.exists():
            target.mkdir(parents=True, exist_ok=True)
            file.write_text(json.dumps(rule, ensure_ascii=False), encoding="utf-8")
            added += 1
    return added


def sheet_id():
    link = os.environ.get("TRAYA_FRAMEWORK_SHEET", "").strip()
    if not link and SHEET_FILE.exists():
        link = SHEET_FILE.read_text(encoding="utf-8-sig").strip()
    m = re.search(r"/spreadsheets/d/([A-Za-z0-9_-]{20,})", link) or re.fullmatch(r"([A-Za-z0-9_-]{20,})", link)
    return m.group(1) if m else None


def refresh_framework(force=False):
    """Downloads the framework sheet and rebuilds prompt.txt and rubric.json from it.

    On any failure the last good build (or the repository copy in app/) stays in use.
    """
    with FW_LOCK:
        if not force and time.time() - FRAMEWORK["checked"] < REFRESH_EVERY:
            return
        FRAMEWORK["checked"] = time.time()
        sid = sheet_id()
        if not sid:
            FRAMEWORK.update(error="no Google Sheet link set (framework_sheet.txt)")
            return
        try:
            url = f"https://docs.google.com/spreadsheets/d/{sid}/export?format=xlsx"
            with urllib.request.urlopen(url, timeout=60) as response:
                data = response.read()
            if not data.startswith(b"PK"):
                raise RuntimeError("the sheet is not shared as 'Anyone with the link can view'")
            work = DATA / "framework_build"
            work.mkdir(parents=True, exist_ok=True)
            (work / "framework.xlsx").write_bytes(data)
            result = subprocess.run(
                [sys.executable, "-I", "-X", "utf8", str(ROOT / "build" / "build_prompt.py"), str(work / "framework.xlsx"), str(work),
                 str(ROOT / "build" / "base_prompt_v4.txt"), str(ROOT / "build" / "bau_forms.json")],
                capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=120)
            if result.returncode != 0:
                last = (result.stderr.strip().splitlines() or ["unknown error"])[-1]
                if "openpyxl" in result.stderr:
                    last = "openpyxl is not installed: run  python -m pip install openpyxl"
                raise RuntimeError(f"could not build from the sheet: {last}")
            BUILT.mkdir(parents=True, exist_ok=True)
            for name in ("prompt.txt", "rubric.json"):
                (work / name).replace(BUILT / name)
            FRAMEWORK.update(source="Google Sheet", at=time.strftime("%d %b %H:%M"), error=None)
        except Exception as exc:
            FRAMEWORK.update(error=str(exc))
        if FRAMEWORK["error"]:
            if (BUILT / "prompt.txt").exists():
                FRAMEWORK["source"] = "last copy from the Google Sheet"
            print(f"Framework: {FRAMEWORK['error']} — using the {FRAMEWORK['source']}")


def framework_label():
    if FRAMEWORK["source"] == "Google Sheet":
        return f"framework: Google Sheet, fetched {FRAMEWORK['at']}"
    return f"framework: {FRAMEWORK['source']} (sheet not read: {FRAMEWORK['error']})"



def log_usage(line, asked):
    """Prints the tokens of one GPT request and appends them to data/usage.jsonl (the last event of the stream carries them)."""
    try:
        u = json.loads(line.decode().split("data:", 1)[1])["usage"]
        if not u:
            return
        cached = (u.get("prompt_tokens_details") or {}).get("cached_tokens", 0)
        reasoning = (u.get("completion_tokens_details") or {}).get("reasoning_tokens", 0)
        kind = "speakers" if asked and int(asked) < MAX_TOKENS else "audit"
        rec = {"t": time.strftime("%Y-%m-%d %H:%M:%S"), "kind": kind, "model": MODEL, "input": u.get("prompt_tokens", 0),
               "cached": cached, "output": u.get("completion_tokens", 0), "reasoning": reasoning, "cost": u.get("cost")}
        print(f"Tokens ({kind}): input {rec['input']:,} (cached {cached:,}) · output {rec['output']:,} (reasoning {reasoning:,})"
              + (f" · ${rec['cost']:.4f}" if rec["cost"] else ""), flush=True)
        with LOCK, open(DATA / "usage.jsonl", "a", encoding="utf-8") as f:
            f.write(json.dumps(rec) + "\n")
    except Exception:
        pass

class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(APP), **kwargs)

    def log_message(self, fmt, *args):
        if "/api/db/" not in self.path:
            super().log_message(fmt, *args)

    # ---------- page ----------
    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path in ("/", "/index.html"):
            refresh_framework()
            html = (APP / "index.html").read_text(encoding="utf-8")
            html = html.replace("<head>", '<head><script src="/claude-shim.js"></script>', 1)
            html = html.replace("calls and rules are saved on this computer", f"saved on this computer · {MODEL} · reasoning {REASONING or 'none'} · {framework_label()}")
            return self.send(200, html.encode(), "text/html; charset=utf-8")
        if path == "/prompt.txt":
            # a prompt built before the Luna-only change (an older copy in data/framework) is trimmed the same way
            src = BUILT / "prompt.txt" if (BUILT / "prompt.txt").exists() else APP / "prompt.txt"
            text = src.read_text(encoding="utf-8")
            if "<role>" in text:
                sys.path.insert(0, str(ROOT / "build"))
                from luna_only import luna_only
                text = luna_only(text)
            return self.send(200, text.encode("utf-8"), "text/plain; charset=utf-8")
        if path == "/rubric.json" and (BUILT / "rubric.json").exists():
            return self.send(200, (BUILT / "rubric.json").read_bytes(), "application/json")
        if path == "/claude-shim.js":
            return self.send(200, SHIM.read_bytes(), "text/javascript; charset=utf-8")
        if path.startswith("/api/db/"):
            return self.db("GET")
        if path == "/api/crm":
            c = crm_notes()
            return self.json(200, {"file": c["file"], "error": c["error"], "calls": c["rows"]})
        super().do_GET()

    def do_PUT(self):
        self.db("PUT") if self.path.startswith("/api/db/") else self.send_error(404)

    def do_DELETE(self):
        self.db("DELETE") if self.path.startswith("/api/db/") else self.send_error(404)

    def do_POST(self):
        if self.path != "/api/sample":
            return self.send_error(404)
        key = os.environ.get(KEY_VAR)
        if not key:
            return self.json(503, {"error": f"{KEY_VAR} is not set: stop the server, set it, and start it again.", "code": "missing_api_key"})
        try:
            payload = json.loads(self.rfile.read(int(self.headers.get("Content-Length", "0"))))
            messages = payload["messages"]
        except Exception:
            return self.json(400, {"error": "Bad request"})
        # a caller may ask for a smaller answer than the default (the speaker pass needs far less than an audit)
        try:
            limit = min(MAX_TOKENS, max(1000, int(payload.get("max_tokens") or MAX_TOKENS)))
        except (TypeError, ValueError):
            limit = MAX_TOKENS
        if PROVIDER == "openai":
            request = {"model": MODEL, "messages": messages, "max_completion_tokens": limit, "stream": True,
                       "stream_options": {"include_usage": True}}
            if REASONING and REASONING != "none":
                request["reasoning_effort"] = REASONING
            headers = {"Authorization": f"Bearer {key}", "Content-Type": "application/json"}
        else:
            request = {"model": MODEL, "messages": messages, "max_tokens": limit, "stream": True, "usage": {"include": True}}
            if REASONING and REASONING != "none":
                request["reasoning"] = {"effort": REASONING, "exclude": True}
            headers = {"Authorization": f"Bearer {key}", "Content-Type": "application/json", "X-Title": "Presale Auto-QA dashboard"}
        req = urllib.request.Request(API_URL, data=json.dumps(request).encode(), method="POST", headers=headers)
        try:
            upstream = urllib.request.urlopen(req, timeout=600)
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode(errors="replace")
            try:
                detail = json.loads(detail)["error"]["message"]
            except Exception:
                pass
            return self.json(exc.code, {"error": f"{NAME}: {detail}", "code": "rate_limited" if exc.code == 429 else "model_error"})
        except Exception as exc:
            return self.json(502, {"error": f"Could not reach {NAME}: {exc}", "code": "network"})
        # pass the event stream straight through (OpenAI and OpenRouter use the same format); the shim reads it
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        try:
            with upstream:
                for line in upstream:
                    if b'"usage"' in line:
                        log_usage(line, payload.get("max_tokens"))
                    self.wfile.write(line)
                    if line.strip() == b"":
                        self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            pass  # the page stopped the request

    # ---------- database ----------
    def db(self, method):
        try:
            parts = [unquote(p) for p in self.path.split("?", 1)[0][len("/api/db/"):].split("/") if p]
            target = db_path(parts)
            if len(parts) % 2 == 1:  # a collection
                if method != "GET":
                    return self.json(405, {"error": "Only reading a whole collection is supported"})
                docs = []
                if target.is_dir():
                    for f in sorted(target.glob("*.json")):
                        try:
                            docs.append({"id": f.stem, "data": json.loads(f.read_text(encoding="utf-8"))})
                        except ValueError:
                            pass
                return self.json(200, {"docs": docs})
            file = target.with_name(target.name + ".json")
            if method == "GET":
                data = json.loads(file.read_text(encoding="utf-8")) if file.exists() else None
                return self.json(200, {"data": data})
            if method == "DELETE":
                with LOCK:
                    file.unlink(missing_ok=True)
                return self.json(200, {"ok": True})
            body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", "0"))))
            data = body.get("data")
            with LOCK:
                if body.get("merge") and file.exists():
                    data = {**json.loads(file.read_text(encoding="utf-8")), **data}
                file.parent.mkdir(parents=True, exist_ok=True)
                tmp = file.with_suffix(".tmp")
                tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
                tmp.replace(file)
            return self.json(200, {"ok": True})
        except ValueError as exc:
            return self.json(400, {"error": str(exc)})
        except Exception as exc:
            return self.json(500, {"error": f"Could not save: {exc}"})

    # ---------- replies ----------
    def json(self, status, payload):
        self.send(status, json.dumps(payload).encode(), "application/json")

    def send(self, status, data, content_type):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass  # the page stopped waiting


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8000"))
    if not os.environ.get(KEY_VAR):
        print("Warning: neither OPENAI_API_KEY nor OPENROUTER_API_KEY is set, so audits will fail.")
    added = 0  # calibration rules are not used: the audit follows the framework, the CRM notes and the scoring guide only
    if added:
        print(f"Added {added} calibration rules from calibration/calibration_rules.json")
    refresh_framework(force=True)
    if FRAMEWORK["source"] == "Google Sheet":
        print(f"Framework: read from the Google Sheet at {FRAMEWORK['at']}")
    print(f"Model: {MODEL} via {NAME} · reasoning {REASONING or 'none'} · saving to {DATA}")
    c = crm_notes()
    if c["error"]:
        print(f"CRM notes: could not read {c['file']}: {c['error']}")
    elif c["file"]:
        print(f"CRM notes: {len(c['rows'])} calls from {c['file']}")
    else:
        print(f"CRM notes: none (put the CRM Excel sheet in {CRM_DIR})")
    print(f"Dashboard: http://127.0.0.1:{port}/")
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
