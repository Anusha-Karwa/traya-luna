"""Run the prompt over whole calls exactly as the dashboard does (120-line parts, 8 lines of context) and report stats."""
import sys, os, json, time, collections, random, glob
sys.path.insert(0, os.path.dirname(__file__)); import prep, run
os.chdir(os.environ.get('EVAL_DIR', os.getcwd()))
tmpl = open(sys.argv[1]).read(); files = sys.argv[2:]; WIN = int(os.environ.get("WIN", "40"))
for f in files:
    L = prep.lines_of(f); t0 = time.time(); labs = {}; missing = 0; fails = 0
    for a in range(0, len(L), WIN):
        b = min(len(L), a + WIN); ctx = (max(0, a - 8), L[max(0, a - 8):a]) if a else None
        try:
            j = run.parse_json(run.call(run.fill(tmpl, L[a:b], a, ctx))[0]); labs.update(run.labels_v3(j, L[a:b], a))
        except Exception as e:
            fails += 1; labs.update({k: ['?'] * len(L[k - 1]['text'].split()) for k in range(a + 1, b + 1)})
    w = collections.Counter(x for k in labs for x in labs[k]); n = sum(w.values())
    seq = [x for k in sorted(labs) for x in labs[k]]; kt = sum(1 for i, x in enumerate(seq) if x == 'K' and (i == 0 or seq[i - 1] != 'K'))
    miss = sum(1 for k in labs if all(x == '?' for x in labs[k]))
    r = dict(file=f, lines=len(L), words=n, coach=round(w['C'] / n * 100, 1), cust=round(w['K'] / n * 100, 1), other=round((w['S'] + w['O']) / n * 100, 1), unclear=round(w['?'] / n * 100, 1), cust_turns=kt, unlabelled_lines=miss, failed_parts=fails, secs=round(time.time() - t0))
    print(json.dumps(r)); sys.stdout.flush()
    json.dump({k: labs[k] for k in labs}, open('out/full_' + os.path.basename(f), 'w'))
