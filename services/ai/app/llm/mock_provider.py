"""AI_MODE=mock: instant, deterministic answers with the real shapes and no model in
memory (architecture AD-13). Lets members without a GPU, and CI, run everything.
"""

import asyncio
import hashlib
from collections.abc import AsyncIterator

from pydantic import BaseModel

from app.llm.mock_values import build_example
from app.llm.provider import GenerationOptions, GenerationResult, ModelState, StructuredResult

MOCK_MODEL = "mock"


def _words(text: str) -> int:
    return max(1, len(text.split()))


class MockProvider:
    @property
    def model_name(self) -> str:
        return MOCK_MODEL

    @staticmethod
    def _text(prompt: str) -> str:
        digest = hashlib.sha256(prompt.encode()).hexdigest()[:8]
        return (
            f"This is a mock answer ({digest}). In mock mode the tutor returns fixed text "
            "so the rest of the app can be built and tested without loading a model."
        )

    async def generate(self, prompt: str, options: GenerationOptions) -> GenerationResult:
        text = self._text(prompt)
        return GenerationResult(text, MOCK_MODEL, _words(prompt), _words(text), latency_ms=1)

    async def stream(self, prompt: str, options: GenerationOptions) -> AsyncIterator[str]:
        for i, word in enumerate(self._text(prompt).split(" ")):
            yield word if i == 0 else f" {word}"
            await asyncio.sleep(0)  # let other tasks run, like a real stream

    async def generate_structured[T: BaseModel](
        self, prompt: str, schema: type[T], options: GenerationOptions
    ) -> StructuredResult[T]:
        value = build_example(schema)
        return StructuredResult(
            value, MOCK_MODEL, _words(prompt), _words(value.model_dump_json()), 1, attempts=1
        )

    async def state(self) -> ModelState:
        return ModelState(available=True, loaded=True)

    async def aclose(self) -> None:
        return None
