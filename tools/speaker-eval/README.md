# Speaker-pass evaluation

Scripts used to build and test the speaker prompt (`app/speaker_prompt.txt`) on real LeadVision transcripts.
They mirror the dashboard: `prep.py` slices transcripts exactly as `src/transcript-loader.js` does, and
`run.py` reads GPT's answers exactly as `src/speakers.js` does (checked word for word on 12,120 words).

**Customer data stays out of this repository.** Keep transcripts, hand labels and outputs in a folder outside it
and point `EVAL_DIR` at that folder. It needs `gold/` (hand labels), `out/` (empty) and the transcript files.

| Script | What it does |
| --- | --- |
| `prep.py FILE A B` | Prints lines A..B of a transcript as the speaker pass numbers them |
| `gold.py gold` | Loads hand labels and counts words per speaker |
| `evalset.py PROMPT v2\|v3\|allC [effort] [tag]` | Runs a prompt on every gold excerpt and scores it per word |
| `vote.py v3 TAG1 TAG2 ...` | Scores saved runs alone and as a majority of 3 |
| `fullrun.py PROMPT FILES...` | Runs whole calls in 40-line parts, as the dashboard does, and reports word shares |

A gold file is `{"file": "...json", "a": 0, "b": 22, "lines": {"12": ["C", "first words", "K", "first words", "C"]}}`:
for each line that is not all Coach, the speaker at its start, then the first words of each new turn and its speaker.
`?` marks words even a careful reader cannot attribute; they are left out of the scores.

Scores: word accuracy, and precision / recall / F1 for the customer's words (accuracy alone flatters a model
that calls everything Coach, because the coach says about 85% of the words).

Run: `OPENROUTER_API_KEY=... EVAL_DIR=/path/to/eval python3 tools/speaker-eval/evalset.py app/speaker_prompt.txt v3`

## Candidate prompt S-v3.2 (not live yet)

`S-v3.2-candidate.txt` replaces every made-up example in S-v3.1 with a real line from the English calls (names and
emails masked as [name]); each quoted phrase was checked against the 178 transcripts. It goes live as
`app/speaker_prompt.txt` only once it scores at least as well as S-v3.1 on the English test excerpts:

`GOLD=gold_en EVAL_DIR=... python3 tools/speaker-eval/evalset.py tools/speaker-eval/S-v3.2-candidate.txt v3`
