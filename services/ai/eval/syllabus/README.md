# Syllabus extraction evaluation (live model, real syllabi)

> **Status: deferred (2026-12-08).** The team has no representative real syllabi yet. This
> evaluation is a **future validation task, not a blocker** for Phase 2 or later phases
> (`docs/model-evaluation.md` § 5). Nothing here has been run with the real model, and no
> results exist yet. Don't fill the results table with synthetic or test syllabi: those
> measure our fixtures, not the model on real documents.

It answers phase-2-plan § 9 "Evaluation": **how much of the live model's draft a student has
to correct**, how many **suggested prerequisites** they keep, and **how long** extraction takes.

The measures come from what the app already stores when a student saves a reviewed draft:
the job's draft (`processing_jobs.result`), its timing (`started_at`, `finished_at`), each saved
topic's `source` (`EXTRACTED`, `EXTRACTED_EDITED`, `MANUAL`) and the saved `AI_SUGGESTED`
prerequisites. `measure_import.sql` (read-only) turns them into one row per syllabus.

**Functional testing is separate and already done:** the upload → worker → review → save
flow is tested end to end with the AI in mock mode (rule-based extraction, no model) by
`apps/web/e2e/syllabus.spec.ts`, and the live code path by `services/ai/tests/test_syllabus_llm.py`
with a scripted fake model. Those tests prove the pipeline works; they say nothing about the
quality of the real model's drafts.

## What you need

- **3 real syllabi** (the plan asks for DBMS, Computer Networks and one more), as given out by
  a college, preferably text PDFs (scanned PDFs need OCR, Phase 3). **Keep them outside the
  repository**, which is public, unless they are publicly published documents.
- The model the team chose (`docs/model-evaluation.md` § 4), pulled in Ollama.
- One reviewer per syllabus who knows the subject, reviewing the draft **as a student would**:
  fix what is wrong, delete what isn't a topic, add what is missing, untick wrong prerequisites.

## Before running the model (12 GB laptop)

1. Close heavy programs (extra browser windows, other chat apps); keep one browser for the app.
2. Ollama is installed and running: `ollama --version`, `ollama list` (the chosen model is
   listed). If `ollama` isn't on PATH: `%LOCALAPPDATA%\Programs\Ollama\ollama.exe`.
3. Memory: Task Manager → Performance → Memory. The bake-off found that a 4B model adds about
   3 GB of system RAM; start with ≥ 4 GB available.
4. `services/ai/.env`: `AI_MODE=live`, `LLM_MODEL=<the chosen model>`. Start `npm run dev:ai`
   and check `/health` says `model.available: true` and `database: ok`
   (setup-guide § 7). The first load after a reboot can take ~2 minutes.

## Procedure (per syllabus)

1. Start the stack (`npm run db:up`, `npm run dev:api`, `npm run dev:ai`, `npm run dev:web`).
2. Create a **new, empty subject** for the syllabus (the measure needs a REPLACE into an empty
   subject; a MERGE mixes old and new topics).
3. Upload the syllabus on the subject page and wait for the draft.
4. Review it as a student (see above), then **Save syllabus**.
5. Right away (before any other change on the subject page), copy the subject ID from the URL
   (`/subjects/<id>`) and run, from the repository root:

   ```powershell
   Get-Content services/ai/eval/syllabus/measure_import.sql | docker compose exec -T db psql -U postgres -d ai_tutor -x -v subject_id=<id> -f -
   ```

   ```bash
   docker compose exec -T db psql -U postgres -d ai_tutor -x -v subject_id=<id> -f - < services/ai/eval/syllabus/measure_import.sql
   ```
6. The `check` column must say `ok`. Copy the row into `docs/model-evaluation.md` § 5, with the
   syllabus name, page count, model and date. Note anything the numbers miss (see below).

## What each column means

| Column | Meaning |
|---|---|
| `draft_topics` | Topics in the model's draft (all depths) |
| `kept_as_is` / `edited` | Saved topics unchanged / changed by the reviewer (title, objectives, minutes, difficulty, weight) |
| `deleted_in_review` | `draft_topics − kept_as_is − edited` |
| `added_by_hand` | Topics the reviewer added during the review |
| `pct_topics_needing_correction` | `(edited + deleted + added) / draft_topics × 100` |
| `suggested` / `suggestions_kept` / `suggestions_removed` | Prerequisites the model suggested / saved / not saved |
| `extraction_seconds` | The worker's time for the job (`finished_at − started_at`), model calls included |
| `queue_seconds` | Wait before a worker picked the job up |
| `attempts` | 1 unless the job failed and was retried |

## Limits (write them next to the results)

- **Moves aren't counted as edits:** a topic moved to another parent or unit without other
  changes stays `EXTRACTED`. Note wrong nesting separately if it matters.
- A suggestion can also disappear because the reviewer deleted one of its topics; that counts
  as "removed".
- Unit titles and unit boundaries aren't measured (note them by eye).
- Times include a cold model load if the model wasn't loaded: run one syllabus first to warm up,
  or note it.

## Verified

`measure_import.sql` was checked on 2026-12-08 against the E2E test database with mock-mode
drafts whose review history was known: a fresh subject with 1 rename, 1 deletion, 1 added topic
and 1 removed suggestion gave exactly 61 / 1 / 1 / 1, 4.8 %, 1 removed; a subject with a topic
from before the import, and one imported twice (MERGE), were both reported `NOT VALID`.
