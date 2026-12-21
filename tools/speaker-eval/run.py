"""Run a speaker prompt on numbered lines via OpenRouter and return word-level labels per line."""
import json, re, ssl, sys, time, urllib.request, os
sys.path.insert(0, os.path.dirname(__file__)); import prep, gold
CTX = ssl.create_default_context(cafile=os.environ.get('SSL_CERT_FILE') or None)
KEY = os.environ.get('OPENROUTER_API_KEY', '')
OPENAI = os.environ.get('LLM_PROVIDER', 'openai' if os.environ.get('OPENAI_API_KEY') or os.environ.get('USE_OPENAI') else 'openrouter') == 'openai'
def call(prompt, effort='medium', model=None):
    if OPENAI:
        url = 'https://api.openai.com/v1/chat/completions'; key = os.environ.get('OPENAI_API_KEY', 'proxy-injected')
        body = {'model': model or os.environ.get('OPENAI_MODEL', 'gpt-5.6-luna'), 'messages': [{'role': 'user', 'content': prompt}], 'max_completion_tokens': 8000}
        if effort != 'none': body['reasoning_effort'] = effort
    else:
        url = 'https://openrouter.ai/api/v1/chat/completions'; key = os.environ.get('OPENROUTER_API_KEY', 'proxy-injected')
        body = {'model': model or 'openai/gpt-5.6-luna', 'messages': [{'role': 'user', 'content': prompt}], 'max_tokens': 8000}
        if effort != 'none': body['reasoning'] = {'effort': effort, 'exclude': True}
    for attempt in range(8):
        try:
            req = urllib.request.Request(url, data=json.dumps(body).encode(),
                headers={'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json'})
            t0 = time.time(); r = json.load(urllib.request.urlopen(req, timeout=600, context=CTX))
            u = r.get('usage', {}); open(os.path.join(os.environ.get('EVAL_DIR', os.getcwd()), 'cost.log'), 'a').write(f"{u.get('cost', 0) or 0} {u.get('prompt_tokens', 0)} {u.get('completion_tokens', 0)}\n")
            return r['choices'][0]['message']['content'], time.time() - t0, u
        except Exception as e:
            err = e; time.sleep(40 if getattr(e, 'code', 0) == 402 else 5 * (attempt + 1))
    raise err
def parse_json(t):
    t = re.sub(r'^```(?:json)?\s*|```\s*$', '', t.strip()); a, b = t.find('{'), t.rfind('}'); return json.loads(t[a:b + 1])
def numbered(L, a=0, ctx=None):
    rows = []
    for k, x in enumerate(L, a + 1):
        rows.append(f"{{{k}}} [{x['ts']}] {('‹' + x['hint'] + '› ') if x['hint'] else ''}{x['text']}")
    return '\n'.join(rows)
def fill(tmpl, L, a, ctx_lines=None):
    t = re.sub(r'^<!--[\s\S]*?-->\s*', '', tmpl)
    t = t.replace('{{LINE_COUNT}}', str(len(L))).replace('{{FIRST}}', str(a + 1)).replace('{{LAST}}', str(a + len(L)))
    ctx = numbered(ctx_lines[1], ctx_lines[0]) if ctx_lines else '(none: this is the start of the call)'
    return t.replace('{{CONTEXT}}', ctx).replace('{{TRANSCRIPT}}', numbered(L, a))
def labels_v2(j, L, a):
    out = {}
    codes = {int(e[0]): str(e[1]).upper()[:1] for e in j.get('speakers', []) if isinstance(e, list) and len(e) > 1}
    splits = {int(s[0]): (s[1], s[2]) for s in j.get('split', []) if isinstance(s, list) and len(s) > 2}
    for k, x in enumerate(L, a + 1):
        c = codes.get(k, '?'); cuts = [c] + (list(splits[k]) if k in splits else [])
        out[k] = gold.apply_cuts(x['text'], cuts)[0]
    return out
def labels_v3(j, L, a):
    out = {}; by = {}
    for e in j.get('lines', j.get('turns', [])):
        if isinstance(e, list) and e: by[int(e[0])] = e
    for k, x in enumerate(L, a + 1):
        e = by.get(k)
        if not e: out[k] = ['?'] * len(x['text'].split()); continue
        rest = [str(v) for v in e[1:]]
        if rest and rest[0] in ('H', 'M', 'L') and len(rest) > 1 and rest[1] in ('C', 'K', 'S', 'O', '?'): rest = rest[1:]
        out[k] = gold.apply_cuts(x['text'], [rest[0].upper()[:1]] + rest[1:])[0]
    return out
