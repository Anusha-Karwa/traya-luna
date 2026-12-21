"""Turn a LeadVision JSON into the numbered lines the speaker pass sees (mirror of the planned loader change)."""
import json, re, sys
MAXW = 35
def tc(sec):
    t = int(sec); h, m, s = t // 3600, t % 3600 // 60, t % 60
    return (f"{h}:{m:02d}:{s:02d}" if h else f"{m:02d}:{s:02d}")
def lines_of(path):
    j = json.load(open(path)); segs = j['transcript']['segments']
    roles = {str(s.get('speaker_role', '')).lower() for s in segs}
    generic = all(re.fullmatch(r'(agent|speaker|unknown|spk|)', r) for r in roles)
    out = []
    for s in segs:
        words = s['text'].split()
        if not words: continue
        hint = '' if generic else re.sub(r'^agent\s*', 'Voice ', str(s.get('speaker_role', '')), flags=re.I)
        st, en = s['start_time'], s['end_time']
        n = max(1, -(-len(words) // MAXW)); size = -(-len(words) // n)
        for i in range(n):
            chunk = words[i * size:(i + 1) * size]
            if not chunk: continue
            t = st + (en - st) * (i * size) / len(words)
            out.append({'ts': tc(t) if i == 0 else '', 'hint': hint, 'text': ' '.join(chunk)})  # only the recording's own times
    return out
if __name__ == '__main__':
    L = lines_of(sys.argv[1]); a, b = int(sys.argv[2]), int(sys.argv[3])
    for k, x in enumerate(L[a:b], a + 1): print(f"{{{k}}} [{x['ts']}] {('‹'+x['hint']+'› ') if x['hint'] else ''}{x['text']}")
