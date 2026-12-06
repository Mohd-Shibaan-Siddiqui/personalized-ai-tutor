# Model bake-off

Chooses the LLM for this laptop with measurements instead of guesses (ai-architecture § 2.4, phase-1-plan § 10). Owner: Member 3.

## What it measures

| Measure | How | Pass threshold |
|---|---|---|
| Speed | tokens/s while writing a ~400-token explanation (Ollama's `eval_count` / `eval_duration`) | ≥ 8 tok/s |
| Time to first token | streamed answer to a ~3,000-token RAG-style prompt | ≤ 8 s |
| Load time | Ollama's `load_duration` on the first call after unloading | (reported) |
| Memory | peak **system** RAM in use (psutil, sampled 4×/s) + model size and share on GPU (`/api/ps`) | ≤ 11 GB in use |
| JSON validity | 30 structured prompts (10 diagram, 10 quiz, 10 rubric) with Ollama's schema-constrained `format`, validated by Pydantic **on the first try** | ≥ 95 % |
| Quality | 15 explanations (DBMS/CN × beginner/advanced), rated **blind** by two members | higher average wins |

The long prompt starts with a random run ID: Ollama reuses a cached prompt prefix, so without it a second run would look unrealistically fast.

## How to run (from `services/ai`, Ollama running, models pulled)

Close other heavy apps first: memory is measured system-wide.

```powershell
uv sync --group bakeoff
uv run --group bakeoff python -m eval.bakeoff.run_bakeoff --label q8_0     # all 3 models
```

**KV-cache comparison.** The setup guide (§ 4.1) sets `OLLAMA_KV_CACHE_TYPE=q8_0` (8-bit context cache), so the first run above uses it. To check that it really helps, run once more with Ollama's default (`f16`). The cache type is a setting of the Ollama *server*, so after changing it, quit Ollama from the tray and start it again:

```powershell
[Environment]::SetEnvironmentVariable('OLLAMA_KV_CACHE_TYPE', $null, 'User')   # back to the default f16
# open a NEW terminal, restart Ollama, then:
uv run --group bakeoff python -m eval.bakeoff.run_bakeoff --label f16
[Environment]::SetEnvironmentVariable('OLLAMA_KV_CACHE_TYPE', 'q8_0', 'User')  # restore, restart Ollama
```

The harness can't ask Ollama which cache type it is using, so the `--label` is your record. It also saves the `OLLAMA_*` variables its own terminal sees, as a cross-check (`results.json` → `meta.ollama_env`).

**Not covered here:** the "grading agreement" measure (ai-architecture § 2.4) needs 10 answers marked by a team member first. It is done in Phase 5, when the evaluation prompts exist.

Quick check that everything works (one model, a few prompts): add `--models qwen3:4b-instruct-2507-q4_K_M --structured 2 --explanations 2 --label smoke`.

Each run writes `results/<time>-<label>/`: `results.json` (all numbers), `summary.md` (table with pass/fail), `explanations.jsonl`.

## Blind quality rating

```powershell
uv run python -m eval.bakeoff.make_rating_sheet eval/bakeoff/results/<run>/explanations.jsonl
```

Two members fill in `rating_sheet.csv` (correctness, clarity, level fit; mark any factual error) **without opening `answer_key.csv`**. Then join the two files on `item` and average per model. A factual error counts heavily against a model.

## Decision

Choose the best-quality model that passes speed, TTFT, JSON and memory. If no 4B model passes, use the 2B fallback on that machine. Record the tables and the decision in `docs/model-evaluation.md` and set `LLM_MODEL` in `services/ai/.env.example`.

`results/` is git-ignored: copy the final tables into `docs/model-evaluation.md`.
