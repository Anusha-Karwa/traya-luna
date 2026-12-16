# Traya Presale Auto-QA dashboard

A dashboard that audits Traya in-store (offline presale) consultations. It reads a consultation transcript in Hindi, Marathi, English or a mix, fills Traya's **FINAL In-Store Auto-QA Framework (14 Dec)** with GPT, scores the visit on the **revised BAU forms** (out of 100), compares the result with the manual auditor's answers and runs a feedback loop that shows what was leaking and which condition was fixed.

It runs as a local web app with a small Python server and the OpenAI Responses API. The API key stays server-side.

## What it does

1. **Pipeline:** upload transcripts or whole folders (LeadVision `.json`, `.txt`, `.srt`, `.vtt`, `.csv`, `.docx`). Each file becomes a call. Manual audits (`.xlsx`) with the same file name are attached to their call.
2. **Fill the rubric:** GPT fills all 99 framework checks for the call's route (Route 1, 2 or 3). Each audit is sent as two requests that run side by side; checks GPT leaves out are asked for again.
3. **Audit score:** each check is linked to a line of the BAU form for the route (*Presales new cx Consultation* for Route 1, *Repeat Cx visit in store* for Routes 2–3). Each form part is Pass, Fail, Critical Fail or NA; Fail and Critical Fail lose the part's marks. Checks that are not on the form are audited but not shown.
4. **Manual comparison and feedback loop:** recall (true pass ÷ (true pass + false fail)) and specificity (true fail ÷ (true fail + false pass)) against the manual auditor; each mismatch is diagnosed and turned into a calibration rule (CAL-xxx).
5. **Reports:** every filled rubric becomes a report. Its PDF is saved to a Google Drive folder and one summary row, with a link to the PDF, is added to a Google Sheet. Once the report is in Drive the call's transcript is removed from the dashboard to save space (calls with a manual audit keep it for the loop).

## Manual auditor workflow

The **Auto vs manual sheet** page accepts the auditor's Google Sheet or `.xlsx`, matches calls by Case ID, and attaches the manual verdicts without replacing the auto audit. The **Manual & loop** page then compares auto and manual outcomes, calculates agreement/recall/specificity, and runs the calibration feedback loop. The dashboard also supports exporting new auto-audit rows in the auditor's parameter-wise sheet format.

## Running locally

Set `OPENAI_API_KEY` and start the server from the project root:

```powershell
$env:OPENAI_API_KEY="your_key"
python server.py
```

Open `http://127.0.0.1:8000/`. Set `OPENAI_MODEL` to override the default model.

## Repository layout

| Path | What it is |
|---|---|
| `app/index.html` | The page that is published (built from `src/`) |
| `app/prompt.txt` | The audit prompt, P-v5 (built by `build/build_prompt.py`) |
| `app/rubric.json` | The framework rows, CRM fields, rulings, edge cases and the two BAU forms with each line's linked checks (built by `build/build_prompt.py`) |
| `src/head.html` | Page head and base styles |
| `src/extra.css` | Additional styles |
| `src/body.html` | Page layout |
| `src/app.js` | The application: pipeline, audit, scoring, comparison and loop, reports, Drive and Sheets |
| `calibration/calibration_rules.json` | Calibration rules exported from the dashboard feedback loop |
| `calibration/calibration_rules_block.txt` | Calibration rules in prompt-insertion format |
| `server.py` | Local OpenAI Responses API proxy; keeps the API key out of the browser |
| `src/transcript-loader.js` | Reads transcript files (LeadVision JSON, subtitles, CSV, Word), detects the language, marks long silences |
| `src/assemble.py` | Builds `app/index.html` from `src/` |
| `build/build_prompt.py` | Builds `app/prompt.txt` and `app/rubric.json` from the framework and the BAU forms |
| `build/base_prompt_v4.txt` | Earlier prompt whose language-handling and product-reference blocks are reused |
| `archive/speaker-pass/` | The speaker-labelling step (receptionist / customer per line, with training), removed from the pipeline for now |

## Building

```bash
python3 src/assemble.py
```

```bash
python3 -I build/build_prompt.py "<FINAL framework .xlsx>" app build/base_prompt_v4.txt "<revised BAU forms .xlsx>"
```

The framework and BAU form spreadsheets are Traya's internal documents and are not in this repository. Both scripts reproduce the published files exactly.

## Not in this repository

No transcripts, manual audits or other customer data are stored here: they contain customers' health details. Keep test transcripts outside the repository.
