"""Word-level labels from a cut list: [code, phrase, code, phrase, code ...] applied to one line's words."""
import json, re, sys
sys.path.insert(0, __import__('os').path.dirname(__file__)); import prep
def norm(w): return re.sub(r'[^\w]', '', w.lower())
def apply_cuts(text, cuts):
    words = text.split(); lab = [cuts[0]] * len(words); pos = 0; ok = True
    for i in range(1, len(cuts) - 1, 2):
        ph = [norm(w) for w in cuts[i].split()]; code = cuts[i + 1]; found = -1
        for j in range(pos, len(words) - len(ph) + 1):
            if [norm(w) for w in words[j:j + len(ph)]] == ph: found = j; break
        if found < 0: ok = False; continue
        for j in range(found, len(words)): lab[j] = code
        pos = found
    return lab, ok
def load(path):
    g = json.load(open(path)); L = prep.lines_of(g['file'])[g['a']:g['b']]; out = []
    for k, x in enumerate(L, g['a'] + 1):
        lab, ok = apply_cuts(x['text'], g['lines'].get(str(k), ['C']))
        if not ok: print('PHRASE NOT FOUND', path, k, file=sys.stderr)
        out.append(lab)
    return g, L, out
if __name__ == '__main__':
    import glob, collections
    tot = collections.Counter()
    for p in sorted(glob.glob(sys.argv[1] + '/*.json')):
        g, L, labs = load(p); c = collections.Counter(x for l in labs for x in l); tot.update(c)
        print(p.split('/')[-1], len(L), 'lines', dict(c))
    print('total', dict(tot))
