# Model Evaluation

> Results of the model bake-off (ai-architecture § 2.4). Harness and how to run it: `services/ai/eval/bakeoff/README.md`. § 5: syllabus extraction with the live model (**deferred**).
> **Status:** full bake-off measured 2026-12-06 (q8_0 KV cache). **Blind quality rating pending** (two members), so the default model is not confirmed yet; § 4 gives the provisional recommendation. `LLM_MODEL` stays `qwen3:4b-instruct-2507-q4_K_M` until the team decides.

## 1. Test machine (lead laptop)

| Item | Value |
|---|---|
| GPU | NVIDIA GeForce RTX 3050 6 GB Laptop GPU (decision D1) |
| RAM | 11.7 GB usable |
| OS / Ollama | Windows 11 · Ollama 0.40.21 |
| Ollama settings | `OLLAMA_KV_CACHE_TYPE=q8_0`, `OLLAMA_FLASH_ATTENTION=1`, `MAX_LOADED_MODELS=1`, `NUM_PARALLEL=1`, `KEEP_ALIVE=30m` |
| Context | `num_ctx` 8192 |

## 2. Smoke run (2026-12-06, harness check only)

One model, 2 structured prompts of each kind (6 in total) and 2 explanations. **Too small to decide anything**; it only shows that the harness works and gives first numbers.

| Model | Load | Speed | TTFT (2,702-token prompt) | JSON valid (first try) | Model in memory | Peak system RAM |
|---|---|---|---|---|---|---|
| `qwen3:4b-instruct-2507-q4_K_M` | 6.1 s | **41.8 tok/s** (≥ 8 ✅) | **1.4 s** (≤ 8 ✅) | 6/6 | 3.61 GB, 100 % on GPU | **11.0 GB** (≤ 11 ✅, but barely) |

What we learned:

1. **Speed and TTFT have a wide margin.** The whole model plus its 8k context fits in the 6 GB of VRAM, so generation runs at about 5× the threshold, and a 2,700-token RAG prompt is read at about 1,950 tok/s.
2. **Memory is the tight constraint, and the model is not the cause.** Before the model loaded, the laptop already had 8.9–9.9 GB in use (Docker Desktop's VM, editor, browser). Loading and running the model added only about 2.1 GB of system RAM, because the weights sit in VRAM. Close other programs before the real run, and note what was open.
3. **Ollama's `format` alone was not enough for diagrams.** In the first smoke run, diagram answers were valid 0/2. The model ignored the node-id pattern `^n\d+$` and used ids like `SYN`. A probe gave 0/3 with `format` only and 3/3 with the schema text also in the prompt. The fix went into the product (`json_instruction()`, ai-architecture § 2.6) and the harness uses the same instruction. Second smoke run: 6/6.
4. **Explanations can be long.** One advanced explanation hit the old 700-token cap. The cap is now 1,500 tokens, and the harness flags answers that still hit it (`CUT OFF`; a column in the rating sheet), so raters don't mark a model down for a cut-off answer.
5. **A cold load can be very slow.** The first live load after a reboot once took 124 s (it reads 2.5 GB from disk). Later loads took 6–8 s. The AI service therefore loads the model at startup (api-documentation § 11).

## 3. Full bake-off (2026-12-06, q8_0 KV cache)

All 3 models, 30 structured prompts (10 diagram, 10 quiz, 10 rubric), 15 explanations, `num_ctx` 8192. Raw data: `services/ai/eval/bakeoff/results/20261206-064125-q8_0/` on the lead laptop (git-ignored).

| Model | Load | Speed | TTFT (~2,700-token prompt) | JSON valid (first try) | RAM before | RAM added | Peak RAM | In memory | Verdict |
|---|---|---|---|---|---|---|---|---|---|
| `qwen3:4b-instruct-2507-q4_K_M` | 9.6 s | 41.4 tok/s ✅ | 1.48 s ✅ | **27/30 = 90 % ❌** | 8.88 GB | 2.78 GB | 11.66 GB ❌ | 3.61 GB, 100 % GPU | fails |
| `qwen3.5:4b` | 7.8 s | **46.0 tok/s** ✅ | 2.24 s ✅ | **30/30** ✅ | 8.16 GB | 3.39 GB | 11.55 GB ❌ | 3.13 GB, 100 % GPU | fails (memory only) |
| `qwen3.5:2b` | 7.2 s | 56.3 tok/s ✅ | 0.65 s ✅ | 30/30 ✅ | 6.93 GB | 3.47 GB | 10.40 GB ✅ | 2.31 GB, 100 % GPU | passes |

"RAM before" is everything else running, measured for each model after unloading the previous one; "RAM added" is what loading and using the model added. Average time per structured answer: 7.6 s, 6.1 s and 4.0 s.

### What the numbers say

1. **Speed is not the constraint.** All three models fit entirely in the 6 GB of VRAM and run at 5–7× the 8 tok/s threshold. A 2,700-token RAG prompt starts answering in about 2 s or less.
2. **The current default fails JSON validity.** `qwen3:4b-instruct` was valid 27/30 times on the first try (needs ≥ 95 %). All 3 failures were diagrams: edges pointing to nodes that don't exist (`n8`, or `n16`–`n21` after a 15-node list) and one node id breaking the `^n\d+$` pattern. In the product, the retry with the validation errors would probably fix some of these (not measured), but the rule is first-try validity. Both qwen3.5 models were 30/30.
3. **The memory "failures" are the other programs, not the models.** The models add only 2.8–3.5 GB of system RAM, because their weights sit in VRAM. What pushes the 4B runs over 11 GB is 8–9 GB already in use: Chrome (≈ 1.5 GB), VS Code, desktop chat apps and Windows itself. With nothing loaded, this laptop sits at ≈ 7.8 GB in normal use. Students will always have a browser open (the tutor runs in one), so this is a real, not artificial, situation: on an 11.7 GB machine, a 4B model plus a normal desktop is right at the limit, and Windows starts paging.
4. **qwen3:4b-instruct is the most verbose:** 3 of 15 explanations hit the 1,500-token cap (≈ 730 words on average), against 1 for qwen3.5:4b (≈ 585 words) and none for the 2B (≈ 620 words). Raters should judge whether the length helps or hurts.

## 4. Decision

**Provisional recommendation: `qwen3.5:4b` as the new default**, if the blind rating does not show it clearly worse than the alternatives. It is the only 4B model that passes JSON validity (30/30), and it is faster than the current default. Keep `qwen3.5:2b` as the documented fallback for weaker machines, or for when this laptop runs out of memory (a decision rule from ai-architecture § 2.4).

**Not decided yet**, because the rule puts quality first, and quality needs humans:

- [ ] Two members rate `services/ai/eval/bakeoff/ratings/2026-12-06-q8_0/rating_sheet.csv` (45 answers, model names hidden): correctness, clarity and level fit, 1–5 each, and mark any factual error. **Don't open the answer key.**
- [ ] Whoever compiles the scores joins the sheets with `answer_key.csv` (only on the lead laptop, in the run folder above; `make_rating_sheet.py --seed 20261206` on the same `explanations.jsonl` recreates the identical shuffle) and fills in the table below.
- [ ] Decide, then set `LLM_MODEL` in `services/ai/.env.example` and the model lines in `CLAUDE.md`.

| Model | Correctness | Clarity | Level fit | Factual errors | Average |
|---|---|---|---|---|---|
| `qwen3:4b-instruct-2507-q4_K_M` | | | | | |
| `qwen3.5:4b` | | | | | |
| `qwen3.5:2b` | | | | | |

**Not measured, by team decision (2026-12-06):** the KV-cache comparison (q8_0 against f16). q8_0 stays, as set in setup-guide § 4.1: it already passes speed and TTFT by a wide margin, and it uses less memory, which is the tight resource. To measure it later, see `services/ai/eval/bakeoff/README.md`.
**Deferred to Phase 5:** grading agreement (needs teacher-marked answers).

## 5. Syllabus extraction on real syllabi (Phase 2): deferred

**Status: not run. There are no results.** Deferred on 2026-12-08 by team decision, because the team has no representative real syllabi yet (the plan asked for DBMS, Computer Networks and one more). This is a **future validation task, not a blocker**: Phase 2 and later phases go ahead without it (phase-2-plan § 11, amended).

**What it will measure** (phase-2-plan § 9): with the chosen model in live mode, per real syllabus, the share of draft topics a student has to correct (edit, delete or add), suggested prerequisites kept vs removed, and extraction time. Procedure, prerequisites (Ollama, model, free RAM) and the read-only measuring query: `services/ai/eval/syllabus/README.md` and `measure_import.sql`. The query was checked on mock-mode drafts with a known review history (see the README); that checks the query, not the model.

**What is already tested, and what it does not tell us:**

| Test | What it proves | What it does NOT measure |
|---|---|---|
| `apps/web/e2e/syllabus.spec.ts` (AI in mock mode, fixture `dbms.txt`) | The whole flow works: upload → worker → draft → review/edit → REPLACE → graph → MERGE keeps topic IDs; scanned PDFs refused | Any model: mock mode extracts with rules, no LLM |
| `services/ai/tests/test_syllabus_samples.py` (3 fixture syllabi: TXT, Markdown, generated PDF) | Text extraction and the rule-based pipeline on realistic layouts | The model's quality; the fixtures were written by us |
| `services/ai/tests/test_syllabus_llm.py` (scripted fake model) | The live code path: prompts, validation, retry, fallback to rules | Real model output: the "model" is a script |
| `dev:web:mock` run (2026-12-08) | The UI flow against MSW mocks | Anything on the server side |

**Also not done yet:** the live extraction path has never run against a real Ollama model (only the scripted fake). The first real run will be this evaluation, or an earlier smoke run if the team wants one.

When the evaluation runs, record one row per syllabus here (from `measure_import.sql`; `check` must be `ok`), with the date, the model and any notes on what the numbers miss (wrong nesting, unit boundaries):

| Syllabus | Pages | Model | Draft topics | Edited | Deleted | Added | % needing correction | Suggested | Kept | Removed | Extraction time | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| *(not run)* | | | | | | | | | | | | |
