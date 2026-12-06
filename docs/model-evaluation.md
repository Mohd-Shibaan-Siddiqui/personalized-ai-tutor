# Model Evaluation

> Results of the model bake-off (ai-architecture § 2.4). Harness and how to run it: `services/ai/eval/bakeoff/README.md`.
> **Status:** harness built and smoke-tested (2026-12-06). **The full bake-off has not been run yet**, so no model has been chosen. `LLM_MODEL` stays `qwen3:4b-instruct-2507-q4_K_M` until it has.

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

## 3. Full bake-off (to do, Member 3)

- [ ] Close other heavy apps; note what stays open (Docker Desktop is needed later, so measure once with and once without it if RAM fails).
- [ ] `run_bakeoff --label q8_0`: all 3 models, all 30 structured + 15 explanation prompts.
- [ ] Switch Ollama to `f16`, run `--label f16` (KV-cache comparison; README).
- [ ] `make_rating_sheet`; two members rate blind; join with the answer key.
- [ ] Fill in the tables below and the decision; set `LLM_MODEL` in `services/ai/.env.example`.

| Model | KV cache | Load (s) | Speed (tok/s) | TTFT (s) | JSON valid | Peak RAM (GB) | Quality (avg 1–5) | Factual errors | Verdict |
|---|---|---|---|---|---|---|---|---|---|
| `qwen3:4b-instruct-2507-q4_K_M` | q8_0 | | | | /30 | | | | |
| `qwen3.5:4b` | q8_0 | | | | /30 | | | | |
| `qwen3.5:2b` | q8_0 | | | | /30 | | | | |

**Decision:** _pending_
