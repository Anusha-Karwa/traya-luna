import sys, os, json, glob, itertools, collections, statistics as st
sys.path.insert(0, os.path.dirname(__file__)); import prep, gold, run, evalset
os.chdir(os.environ.get('EVAL_DIR', os.getcwd()))
def labs_of(tag, name, fmt):
    g, Lg, ref = gold.load(f"{os.environ.get('GOLD','gold')}/{name}.json"); allL = prep.lines_of(g['file']); W = int(os.environ.get('WIN', '0'))
    if W: s = (g['a'] // W) * W; L = allL[s:s + W]
    else: s = max(0, g['a'] - 20); L = allL[s:g['b']]
    p = f'out/{tag}_{name}.json.txt'
    if not os.path.exists(p) or not open(p).read().strip(): return None, ref, g
    j = run.parse_json(open(p).read()); labs = (run.labels_v2 if fmt == 'v2' else run.labels_v3)(j, L, s)
    return [labs[k] for k in range(g['a'] + 1, g['b'] + 1)], ref, g
NAMES = sorted(os.path.basename(x)[:-5] for x in glob.glob(os.environ.get('GOLD', 'gold') + '/*.json'))
def f1(c):
    p = c['tk'] / c['pk'] if c['pk'] else 0; r = c['tk'] / c['gk'] if c['gk'] else 0; return 2 * p * r / (p + r) if p + r else 0, p, r, c['ok'] / c['n']
def score_tags(tags, fmt):
    tot = collections.Counter()
    for name in NAMES:
        runs = [labs_of(t, name, fmt) for t in tags]; runs = [r for r in runs if r[0]]
        if not runs: return None
        ref = runs[0][1]
        for i, line in enumerate(ref):
            for w in range(len(line)):
                votes = collections.Counter(r[0][i][w] for r in runs); best = max(votes.values())
                pred = 'K' if votes.get('K', 0) == best else votes.most_common(1)[0][0]   # tie -> K when K is among the top
                tot += evalset.score([pred], [line[w]])
    return f1(tot)
fmt = sys.argv[1]; tags = sys.argv[2:]
singles = [score_tags([t], fmt) for t in tags]; singles = [s for s in singles if s]
print('single runs   F1 mean %.3f  (min %.2f max %.2f)  n=%d' % (st.mean(s[0] for s in singles), min(s[0] for s in singles), max(s[0] for s in singles), len(singles)))
trip = [score_tags(list(c), fmt) for c in itertools.combinations(tags, 3)]; trip = [t for t in trip if t]
print('vote of 3     F1 mean %.3f  (min %.2f max %.2f)  P %.2f R %.2f acc %.3f  n=%d' % (st.mean(t[0] for t in trip), min(t[0] for t in trip), max(t[0] for t in trip), st.mean(t[1] for t in trip), st.mean(t[2] for t in trip), st.mean(t[3] for t in trip), len(trip)))
