"""LLM calls to a local Ollama server over its REST API (https://docs.ollama.com/api).

Plain httpx instead of a client library: the requests are visible here, and tests can
replace Ollama with httpx.MockTransport.
"""

import json
import time
from collections.abc import AsyncIterator
from typing import Any

import httpx
from pydantic import BaseModel, ValidationError

from app.llm.errors import model_output_invalid, model_unavailable
from app.llm.provider import GenerationOptions, GenerationResult, ModelState, StructuredResult


def json_instruction(json_schema: dict[str, Any]) -> str:
    """The schema goes into the prompt as well as into `format`. Ollama's `format` forces
    the JSON structure (keys, types) but not every rule (a regex `pattern`, for example),
    and the model can only follow rules it can read. Measured in the bake-off smoke run:
    diagram answers were valid 0/3 with `format` only, 3/3 with the schema in the prompt.
    """
    return (
        "\n\nAnswer with one JSON object that matches this JSON Schema, with no text before "
        f"or after it:\n{json.dumps(json_schema, separators=(',', ':'))}"
    )


def _short_errors(error: ValidationError) -> list[str]:
    return [f"{'.'.join(str(p) for p in e['loc']) or '(root)'}: {e['msg']}" for e in error.errors()]


class OllamaProvider:
    def __init__(
        self,
        base_url: str,
        model: str,
        num_ctx: int,
        timeout_seconds: float,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self._model = model
        self._num_ctx = num_ctx
        self._client = httpx.AsyncClient(
            base_url=base_url,
            timeout=httpx.Timeout(timeout_seconds, connect=5.0),
            transport=transport,
        )

    @property
    def model_name(self) -> str:
        return self._model

    def _body(
        self,
        prompt: str,
        options: GenerationOptions,
        *,
        stream: bool,
        schema: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        messages = []
        if options.system:
            messages.append({"role": "system", "content": options.system})
        messages.append({"role": "user", "content": prompt})
        model_options: dict[str, Any] = {
            "temperature": options.temperature,
            "num_ctx": options.num_ctx or self._num_ctx,
        }
        if options.max_tokens is not None:
            model_options["num_predict"] = options.max_tokens
        body: dict[str, Any] = {
            "model": self._model,
            "messages": messages,
            "stream": stream,
            # No hidden "thinking" tokens: slower, and we never show or use them.
            "think": False,
            "options": model_options,
        }
        if schema is not None:
            body["format"] = schema  # Ollama constrains the output to this JSON Schema
        return body

    @staticmethod
    def _raise_for_status(response: httpx.Response, text: str) -> None:
        if response.status_code == 404 and "not found" in text.lower():
            raise model_unavailable("model not pulled in Ollama")
        if response.status_code >= 400:
            raise model_unavailable(f"Ollama answered HTTP {response.status_code}")

    async def _post(self, body: dict[str, Any]) -> dict[str, Any]:
        try:
            response = await self._client.post("/api/chat", json=body)
        except httpx.TimeoutException as exc:
            raise model_unavailable("Ollama timed out") from exc
        except httpx.HTTPError as exc:
            raise model_unavailable("Ollama is not reachable") from exc
        self._raise_for_status(response, response.text)
        data: dict[str, Any] = response.json()
        return data

    def _result(self, data: dict[str, Any], started: float) -> GenerationResult:
        return GenerationResult(
            text=data["message"]["content"],
            model=self._model,
            prompt_tokens=int(data.get("prompt_eval_count", 0)),
            completion_tokens=int(data.get("eval_count", 0)),
            latency_ms=round((time.perf_counter() - started) * 1000),
        )

    async def generate(self, prompt: str, options: GenerationOptions) -> GenerationResult:
        started = time.perf_counter()
        return self._result(await self._post(self._body(prompt, options, stream=False)), started)

    async def stream(self, prompt: str, options: GenerationOptions) -> AsyncIterator[str]:
        body = self._body(prompt, options, stream=True)
        try:
            async with self._client.stream("POST", "/api/chat", json=body) as response:
                if response.status_code >= 400:
                    self._raise_for_status(response, (await response.aread()).decode())
                async for line in response.aiter_lines():
                    if not line:
                        continue
                    chunk = json.loads(line)
                    if "error" in chunk:
                        raise model_unavailable("Ollama reported an error while streaming")
                    content = chunk.get("message", {}).get("content", "")
                    if content:
                        yield content
                    if chunk.get("done"):
                        return
        except httpx.TimeoutException as exc:
            raise model_unavailable("Ollama timed out") from exc
        except httpx.HTTPError as exc:
            raise model_unavailable("Ollama is not reachable") from exc

    async def generate_structured[T: BaseModel](
        self, prompt: str, schema: type[T], options: GenerationOptions
    ) -> StructuredResult[T]:
        """JSON constrained by the schema, validated by Pydantic, retried ONCE with the
        validation errors, otherwise MODEL_OUTPUT_INVALID. The output is only parsed as
        data: it is never executed or evaluated.
        """
        started = time.perf_counter()
        json_schema = schema.model_json_schema()
        instruction = json_instruction(json_schema)
        attempt_prompt = prompt + instruction
        prompt_tokens = completion_tokens = 0
        errors: list[str] = []
        for attempt in (1, 2):
            data = await self._post(
                self._body(attempt_prompt, options, stream=False, schema=json_schema)
            )
            prompt_tokens += int(data.get("prompt_eval_count", 0))
            completion_tokens += int(data.get("eval_count", 0))
            text = data["message"]["content"]
            try:
                value = schema.model_validate_json(text)
            except ValidationError as error:
                errors = _short_errors(error)
                attempt_prompt = (
                    f"{prompt}{instruction}\n\nYour previous answer was invalid:\n"
                    + "\n".join(f"- {e}" for e in errors)
                    + f"\n\nPrevious answer:\n{text[:2000]}\n\nReturn a corrected JSON object."
                )
                continue
            return StructuredResult(
                value=value,
                model=self._model,
                prompt_tokens=prompt_tokens,
                completion_tokens=completion_tokens,
                latency_ms=round((time.perf_counter() - started) * 1000),
                attempts=attempt,
            )
        raise model_output_invalid(errors)

    async def warm_up(self) -> None:
        """Loads the model into memory now, so the first student request doesn't wait for
        it (a cold load from disk took ~2 minutes on the team laptop). Ollama loads a
        model when it receives a request with no prompt. Uses a long timeout on purpose.
        """
        await self._client.post(
            "/api/generate", json={"model": self._model}, timeout=httpx.Timeout(600.0)
        )

    async def state(self) -> ModelState:
        try:
            tags = (await self._client.get("/api/tags", timeout=3.0)).json()
            running = (await self._client.get("/api/ps", timeout=3.0)).json()
        except (httpx.HTTPError, ValueError):
            return ModelState(available=False, loaded=False)
        names = {m.get("name") for m in tags.get("models", [])}
        available = self._model in names or f"{self._model}:latest" in names
        loaded = next(
            (
                m
                for m in running.get("models", [])
                if m.get("name") in (self._model, f"{self._model}:latest")
            ),
            None,
        )
        details = (
            {"size": int(loaded.get("size", 0)), "sizeVram": int(loaded.get("size_vram", 0))}
            if loaded
            else {}
        )
        return ModelState(available=available, loaded=loaded is not None, details=details)

    async def aclose(self) -> None:
        await self._client.aclose()
