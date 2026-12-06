"""Model bake-off (ai-architecture § 2.4, phase-1-plan § 10).

Measures, for each model, on THIS machine:
  speed        tokens/s while generating a ~400-token explanation (Ollama's eval counters)
  ttft         time to first token for a ~3,000-token RAG-style prompt (streamed)
  load         how long Ollama took to load the model from disk
  memory       peak system RAM in use (psutil) and the model's size in RAM/VRAM (/api/ps)
  json         share of structured prompts valid on the FIRST try (schema + checks)
  explanations saved for blind human rating (make_rating_sheet.py)

Run from services/ai (Ollama running, models pulled):
    uv run --group bakeoff python -m eval.bakeoff.run_bakeoff --label q8_0
    uv run --group bakeoff python -m eval.bakeoff.run_bakeoff --label f16
    (the second run after switching Ollama to the f16 KV cache; see README)

Quick smoke test (a few prompts, one model):
    uv run --group bakeoff python -m eval.bakeoff.run_bakeoff \
        --models qwen3:4b-instruct-2507-q4_K_M --structured 3 --explanations 2 --label smoke
"""

import argparse
import json
import os
import platform
import threading
import time
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx
import psutil
from pydantic import ValidationError

from app.llm.ollama_provider import json_instruction
from eval.bakeoff.schemas import SCHEMAS

HERE = Path(__file__).parent
PROMPTS = HERE / "prompts"
RESULTS = HERE / "results"
DEFAULT_MODELS = ["qwen3:4b-instruct-2507-q4_K_M", "qwen3.5:4b", "qwen3.5:2b"]
NUM_CTX = 8192
GB = 1024**3

# Decision rule thresholds (ai-architecture § 2.4).
MIN_TOKENS_PER_SECOND = 8.0
MAX_TTFT_SECONDS = 8.0
MIN_JSON_VALIDITY = 0.95
MAX_SYSTEM_RAM_GB = 11.0

TUTOR_SYSTEM = (
    "You are a patient tutor for college students. Explain clearly and correctly, "
    "adapt to the student's level, and use short examples."
)
LEVEL_HINT = {
    "BEGINNER": "The student is a beginner: avoid jargon and build up from basics.",
    "ADVANCED": "The student is advanced: be precise and technical, skip the basics.",
}


class MemorySampler:
    """Samples system RAM in use every 0.25 s on a background thread; keeps the peak."""

    def __init__(self) -> None:
        self.peak_used = psutil.virtual_memory().used
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._run, daemon=True)

    def _run(self) -> None:
        while not self._stop.wait(0.25):
            self.peak_used = max(self.peak_used, psutil.virtual_memory().used)

    def __enter__(self) -> "MemorySampler":
        self._thread.start()
        return self

    def __exit__(self, *_: object) -> None:
        self._stop.set()
        self._thread.join()


def chat_body(model: str, prompt: str, **extra: Any) -> dict[str, Any]:
    options = {"num_ctx": NUM_CTX, "temperature": extra.pop("temperature", 0.2)}
    if "num_predict" in extra:
        options["num_predict"] = extra.pop("num_predict")
    messages = [{"role": "user", "content": prompt}]
    if system := extra.pop("system", None):
        messages.insert(0, {"role": "system", "content": system})
    return {"model": model, "messages": messages, "think": False, "options": options, **extra}


def unload_all(client: httpx.Client) -> None:
    """Unloads every model so each one is measured from a cold(ish) start."""
    for running in client.get("/api/ps").json().get("models", []):
        client.post("/api/generate", json={"model": running["name"], "keep_alive": 0})
    deadline = time.time() + 60
    while client.get("/api/ps").json().get("models") and time.time() < deadline:
        time.sleep(0.5)


def rag_prompt() -> str:
    """~3,000 tokens of numbered sources plus a question. The run ID comes FIRST so
    Ollama can't reuse a cached prompt prefix from an earlier run."""
    passages = [p.strip() for p in (PROMPTS / "rag_sources.txt").read_text("utf-8").split("---")]
    sources: list[str] = []
    while sum(len(s) for s in sources) < 12_000:  # ~4 characters per token
        n = len(sources) + 1
        sources.append(f'<source id="S{n}">\n{passages[(n - 1) % len(passages)]}\n</source>')
    return (
        f"Run {uuid.uuid4()}.\nAnswer the question using only the sources below. "
        "Cite sources as [S1], [S2].\n\n"
        + "\n\n".join(sources)
        + "\n\nQuestion: Why is BCNF stricter than 3NF, and how does strict two-phase locking "
        "help recovery?"
    )


def measure_speed(client: httpx.Client, model: str) -> dict[str, Any]:
    body = chat_body(
        model,
        "Explain database normalization from 1NF to BCNF with one running example.",
        system=TUTOR_SYSTEM,
        num_predict=400,
        stream=False,
    )
    data = client.post("/api/chat", json=body).json()
    eval_seconds = data.get("eval_duration", 0) / 1e9
    return {
        "load_seconds": round(data.get("load_duration", 0) / 1e9, 2),
        "completion_tokens": data.get("eval_count", 0),
        "tokens_per_second": round(data.get("eval_count", 0) / eval_seconds, 2)
        if eval_seconds
        else 0.0,
    }


def measure_ttft(client: httpx.Client, model: str) -> dict[str, Any]:
    body = chat_body(model, rag_prompt(), num_predict=200, stream=True)
    started = time.perf_counter()
    first: float | None = None
    final: dict[str, Any] = {}
    with client.stream("POST", "/api/chat", json=body) as response:
        for line in response.iter_lines():
            if not line:
                continue
            chunk = json.loads(line)
            if first is None and chunk.get("message", {}).get("content"):
                first = time.perf_counter() - started
            if chunk.get("done"):
                final = chunk
    return {
        "ttft_seconds": round(first, 2) if first is not None else None,
        "prompt_tokens": final.get("prompt_eval_count", 0),
        "prompt_tokens_per_second": round(
            final.get("prompt_eval_count", 0) / (final.get("prompt_eval_duration", 1) / 1e9), 1
        ),
    }


def model_memory(client: httpx.Client, model: str) -> dict[str, Any]:
    for running in client.get("/api/ps").json().get("models", []):
        if running["name"] == model:
            size, vram = running.get("size", 0), running.get("size_vram", 0)
            return {
                "model_size_gb": round(size / GB, 2),
                "model_vram_gb": round(vram / GB, 2),
                "on_gpu_percent": round(100 * vram / size) if size else 0,
            }
    return {}


def run_structured(client: httpx.Client, model: str, limit: int | None) -> dict[str, Any]:
    tasks = json.loads((PROMPTS / "structured.json").read_text("utf-8"))
    if limit is not None:  # keep the mix: the first `limit` prompts of each kind
        tasks = [t for kind in SCHEMAS for t in [x for x in tasks if x["kind"] == kind][:limit]]
    outcomes = []
    for task in tasks:
        schema = SCHEMAS[task["kind"]]
        body = chat_body(
            model,
            # Same instruction as the product (schema in the prompt AND in `format`).
            task["prompt"] + json_instruction(schema.model_json_schema()),
            format=schema.model_json_schema(),
            temperature=0.1,
            stream=False,
        )
        started = time.perf_counter()
        text = client.post("/api/chat", json=body).json()["message"]["content"]
        try:
            schema.model_validate_json(text)  # parsed as data only, never executed
            valid, error = True, None
        except ValidationError as exc:
            valid, error = False, exc.errors()[0]["msg"]
        outcomes.append(
            {
                "id": task["id"],
                "kind": task["kind"],
                "valid": valid,
                "error": error,
                "output": None if valid else text[:500],  # to see what went wrong
                "seconds": round(time.perf_counter() - started, 1),
            }
        )
        print(f"    {task['id']}: {'valid' if valid else 'INVALID: ' + str(error)}")
    valid_count = sum(o["valid"] for o in outcomes)
    return {
        "json_valid": valid_count,
        "json_total": len(outcomes),
        "json_validity": round(valid_count / len(outcomes), 3) if outcomes else None,
        "json_outcomes": outcomes,
    }


def run_explanations(client: httpx.Client, model: str, limit: int | None) -> list[dict[str, Any]]:
    prompts = json.loads((PROMPTS / "explanations.json").read_text("utf-8"))[:limit]
    answers = []
    for item in prompts:
        body = chat_body(
            model,
            f"{LEVEL_HINT[item['level']]}\n\n{item['prompt']}",
            system=TUTOR_SYSTEM,
            temperature=0.6,
            num_predict=1500,  # a safety cap, not a target: answers must not be cut off
            stream=False,
        )
        data = client.post("/api/chat", json=body).json()
        truncated = data.get("done_reason") == "length"
        answers.append(
            {**item, "model": model, "answer": data["message"]["content"], "truncated": truncated}
        )
        note = " (CUT OFF)" if truncated else ""
        print(f"    {item['id']}: {data.get('eval_count', 0)} tokens{note}")
    return answers


def verdict(r: dict[str, Any]) -> dict[str, bool | None]:
    validity = r.get("json_validity")
    return {
        "speed": r["tokens_per_second"] >= MIN_TOKENS_PER_SECOND,
        "ttft": r["ttft_seconds"] is not None and r["ttft_seconds"] <= MAX_TTFT_SECONDS,
        "json": None if validity is None else validity >= MIN_JSON_VALIDITY,
        "memory": r["peak_system_ram_gb"] <= MAX_SYSTEM_RAM_GB,
    }


def write_summary(folder: Path, meta: dict[str, Any], results: list[dict[str, Any]]) -> None:
    mark = {True: "pass", False: "**FAIL**", None: "n/a"}
    lines = [
        f"# Bake-off run `{meta['label']}` ({meta['started']})",
        "",
        f"Machine: {meta['machine']} · RAM {meta['total_ram_gb']} GB · "
        f"Ollama {meta['ollama_version']} · num_ctx {NUM_CTX}",
        "",
        f"Thresholds: speed ≥ {MIN_TOKENS_PER_SECOND} tok/s · TTFT ≤ {MAX_TTFT_SECONDS} s · "
        f"JSON ≥ {MIN_JSON_VALIDITY:.0%} · peak system RAM ≤ {MAX_SYSTEM_RAM_GB} GB",
        "",
        "| Model | Load (s) | Speed (tok/s) | TTFT (s) | Prompt tok | JSON valid "
        "| RAM before (GB) | RAM added (GB) | Peak RAM (GB) | Model size / on GPU | Verdict |",
        "|---|---|---|---|---|---|---|---|---|---|---|",
    ]
    for r in results:
        v = r["verdict"]
        lines.append(
            f"| `{r['model']}` | {r['load_seconds']} "
            f"| {r['tokens_per_second']} ({mark[v['speed']]}) "
            f"| {r['ttft_seconds']} ({mark[v['ttft']]}) | {r['prompt_tokens']} "
            f"| {r['json_valid']}/{r['json_total']} ({mark[v['json']]}) "
            f"| {r['baseline_ram_gb']} | {r['ram_added_gb']} "
            f"| {r['peak_system_ram_gb']} ({mark[v['memory']]}) "
            f"| {r.get('model_size_gb', '?')} GB / {r.get('on_gpu_percent', '?')}% "
            f"| {'passes' if all(x is not False for x in v.values()) else 'fails'} |"
        )
    lines += [
        "",
        "Peak RAM is system-wide: RAM before (other programs, measured per model after "
        "unloading the previous one) + RAM added (the model). If it fails, look at RAM before, "
        "close other programs (Docker Desktop's VM, browsers) and re-run.",
        "",
        "Quality is not in this table: rate `explanations.jsonl` blind with "
        "`make_rating_sheet.py`, then apply the decision rule in ai-architecture § 2.4.",
    ]
    (folder / "summary.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawTextHelpFormatter
    )
    parser.add_argument("--models", nargs="+", default=DEFAULT_MODELS)
    parser.add_argument("--label", default="run", help="e.g. q8_0 or f16 (the KV cache setting)")
    parser.add_argument("--ollama", default="http://127.0.0.1:11434")
    parser.add_argument(
        "--structured", type=int, default=None, help="prompts per kind (default all 10)"
    )
    parser.add_argument("--explanations", type=int, default=None, help="how many (default all 15)")
    args = parser.parse_args()

    started = datetime.now(UTC)
    folder = RESULTS / f"{started:%Y%m%d-%H%M%S}-{args.label}"
    folder.mkdir(parents=True)
    client = httpx.Client(base_url=args.ollama, timeout=httpx.Timeout(900.0, connect=5.0))
    meta = {
        "label": args.label,
        "started": started.isoformat(timespec="seconds"),
        "machine": f"{platform.system()} {platform.release()} · {platform.processor()}",
        "total_ram_gb": round(psutil.virtual_memory().total / GB, 1),
        "ollama_version": client.get("/api/version").json().get("version"),
        # What THIS terminal sees. Ollama uses the values it was started with, so the
        # --label is the real record; this is a cross-check.
        "ollama_env": {
            name: os.environ.get(name)
            for name in ("OLLAMA_KV_CACHE_TYPE", "OLLAMA_FLASH_ATTENTION", "OLLAMA_NUM_PARALLEL")
        },
        "models": args.models,
    }
    results: list[dict[str, Any]] = []
    explanations: list[dict[str, Any]] = []
    for model in args.models:
        print(f"\n== {model}")
        unload_all(client)
        baseline = psutil.virtual_memory().used  # per model: other programs change
        with MemorySampler() as memory:
            print("  speed (400-token explanation, includes the model load) ...")
            result: dict[str, Any] = {"model": model, **measure_speed(client, model)}
            result |= model_memory(client, model)
            print("  time to first token (~3,000-token prompt) ...")
            result |= measure_ttft(client, model)
            print("  structured JSON ...")
            result |= run_structured(client, model, args.structured)
            print("  explanations ...")
            explanations += run_explanations(client, model, args.explanations)
        result["peak_system_ram_gb"] = round(memory.peak_used / GB, 2)
        # What loading and running the model added; the rest was other programs.
        result["ram_added_gb"] = round((memory.peak_used - baseline) / GB, 2)
        result["baseline_ram_gb"] = round(baseline / GB, 2)
        result["verdict"] = verdict(result)
        results.append(result)
        print(
            f"  -> {result['tokens_per_second']} tok/s, TTFT {result['ttft_seconds']} s, "
            f"JSON {result['json_valid']}/{result['json_total']}, peak RAM "
            f"{result['peak_system_ram_gb']} GB"
        )

    (folder / "results.json").write_text(
        json.dumps({"meta": meta, "results": results}, indent=2), encoding="utf-8"
    )
    with (folder / "explanations.jsonl").open("w", encoding="utf-8") as out:
        for item in explanations:
            out.write(json.dumps(item, ensure_ascii=False) + "\n")
    write_summary(folder, meta, results)
    print(f"\nwrote {folder}")


if __name__ == "__main__":
    main()
