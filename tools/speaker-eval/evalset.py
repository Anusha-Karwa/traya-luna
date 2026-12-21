"""Score a prompt on the gold excerpts: python3 evalset.py PROMPT v2|v3 [effort] [tag]"""
import json, glob, sys, os, collections, concurrent.futures as cf
sys.path.insert(0, os.path.dirname(__file__)); import prep, gold, run
SP = os.environ.get('EVAL_DIR', os.getcwd())
def score(pred, ref):
    c = collections.Counter()
    for p, r in zip(pred, ref):
        if r == '?': continue
        c['n'] += 1; c['ok'] += p == r
        if r == 'K': c['gk'] += 1
        if p == 'K': c['pk'] += 1
        if p == 'K' and r == 'K': c['tk'] += 1
    return c
def one(gp, tmpl, fmt, effort):
    g, Lg, ref = gold.load(gp); allL = prep.lines_of(os.path.join(SP, g['file']) if not g['file'].startswith('/') else g['file'])
    W = int(os.environ.get('WIN', '0'))
    if W: s = (g['a'] // W) * W; L = allL[s:s + W]
    else: s = max(0, g['a'] - 20); L = allL[s:g['b']]
    if fmt == 'allC': labs = {k: ['C'] * len(x['text'].split()) for k, x in enumerate(L, s + 1)}; secs = 0; raw = ''
    else:
        raw, secs, _ = run.call(run.fill(tmpl, L, s), effort)
        j = run.parse_json(raw); labs = (run.labels_v2 if fmt == 'v2' else run.labels_v3)(j, L, s)
    c = collections.Counter()
    for i, k in enumerate(range(g['a'] + 1, g['b'] + 1)): c += score(labs[k], ref[i])
    return os.path.basename(gp), c, secs, raw
if __name__ == '__main__':
    os.chdir(SP); tmpl = open(sys.argv[1]).read() if sys.argv[2] != 'allC' else ''; fmt = sys.argv[2]
    effort = sys.argv[3] if len(sys.argv) > 3 else 'medium'; tag = sys.argv[4] if len(sys.argv) > 4 else fmt
    tot = collections.Counter(); res = []
    with cf.ThreadPoolExecutor(int(os.environ.get("PAR","2"))) as ex:
        for name, c, secs, raw in ex.map(lambda p: one(p, tmpl, fmt, effort), sorted(glob.glob(os.environ.get('GOLD', 'gold') + '/*.json'))):
            tot += c; res.append((name, c, secs)); open(f'out/{tag}_{name}.txt', 'w').write(raw)
    def fmtc(c):
        p = c['tk'] / c['pk'] if c['pk'] else 0; r = c['tk'] / c['gk'] if c['gk'] else 0; f = 2 * p * r / (p + r) if p + r else 0
        return f"acc {c['ok']/c['n']:.1%}  cust P {p:.0%} R {r:.0%} F1 {f:.2f}"
    for name, c, secs in res: print(f'{tag:14s} {name}  {fmtc(c)}  {secs:.0f}s')
    print(f'{tag:14s} TOTAL   {fmtc(tot)}')
