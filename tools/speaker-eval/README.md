# Speaker-pass evaluation

Scripts used to build and test the speaker prompt (`app/speaker_prompt.txt`) on real LeadVision transcripts.
They mirror the dashboard: `prep.py` slices transcripts exactly as `src/transcript-loader.js` does, and
`run.py` reads GPT's answers exactly as `src/speakers.js` does.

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

## Results (customer F1, GPT-5.6 Luna, reasoning medium)

Only the 34 audited calls are used. The prompt was written from 10 of the 15 calls with the steadiest segmentation;
the other 5 were hand-labelled (2,259 words) and kept back for testing (`GOLD=gold15`).

| Prompt | Single runs (mean of 5) | Majority of 3 runs |
| --- | --- | --- |
| **S-15.1 (live)** | **0.82** (precision 80%, recall 86%) | **0.84** |
| S-15.2 (tried: "read for meaning in any language", boundary rules; `S-15.2-tried.txt`) | 0.82 | 0.84 |

S-15.2 gave no gain, so S-15.1 stays live. Single runs vary by about ±0.04, so a smaller change cannot be seen with 5 runs.

Self-check: with S-15.1, words all 3 runs agree on were right 97.8% of the time and disputed words 63.8%; the
dashboard's estimated accuracy uses these two numbers.

`USE_OPENAI=1` (or `OPENAI_API_KEY`) sends the runs to OpenAI.
