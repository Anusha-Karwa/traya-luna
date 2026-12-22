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

## Results (customer F1, mean of 5 runs, GPT-5.6 Luna, reasoning medium)

Marathi calls are out of scope, so the Marathi excerpt is left out of the Hindi set.

| Prompt | Hindi set: 5 excerpts, mostly Hindi / Hindi-English | English set: 5 excerpts, 2,573 words |
| --- | --- | --- |
| Everything labelled Coach | 0.00 | 0.00 |
| S-v2 | 0.76 | not run |
| S-v3.1 (made-up examples) | 0.82 | 0.78 (precision 73%, recall 84%) |
| S-v3.2 (real examples) | 0.81 (3 runs) | 0.78 (73% / 83%) |
| S-v3.3 (+ tablet-form rule) | 0.87 (3 runs) | 0.78 (82% / 75%) |
| S-v3.4 | 0.86 | 0.78 (80% / 76%) |
| **S-v3.5 (Marathi removed; live until S-15.1)** | **0.83** | **0.82 (81% / 82%)** |

Asking GPT three times and keeping the majority adds about 0.03 (S-v3.5: English 0.84, Hindi 0.87).

`GOLD=gold_en` picks the English hand labels. `USE_OPENAI=1` (or `OPENAI_API_KEY`) sends the runs to OpenAI.

## S-15.1 (built only from 15 store calls, live)

`app/speaker_prompt.txt` (S-15.1) was written only from 15 consultations whose segmentation runs agreed most (10 used for its
rules and examples, 5 kept back for testing). On hand-labelled stretches of the 5 held-back calls (2,259 words,
5 runs each) it scored customer F1 0.82-0.83 (precision 80%, recall 86%), against 0.87 (precision 89%, recall 86%)
for S-v3.5 on the same stretches. It was made live on request so that segmentation follows those 15 calls;
S-v3.5 is kept in `S-v3.5.txt`.

### S-15.2 (tried, not adopted)

`S-15.2-tried.txt` adds to S-15.1 a "read for meaning in any language" section (you / I cues in Hindi, Telugu, Kannada,
Tamil, Marathi), "the question runs to the last choice read out", read-backs with "your / aapka", and short answers at
the end of a line. Customer F1, majority of 3 runs:

| Set | S-15.1 (live) | S-15.2 | S-v3.5 |
| --- | --- | --- | --- |
| 5 held-back calls from the 15-call set | 0.84 | 0.84 | 0.87 (single runs) |
| English set (5 calls outside the 34) | 0.78 | 0.74 | 0.86 |
| Hindi set (5 calls outside the 34) | 0.84 | 0.81 | 0.84 |

No gain, so S-15.1 stays live. Single runs vary by about ±0.04, so a smaller change cannot be seen with 3-5 runs.
