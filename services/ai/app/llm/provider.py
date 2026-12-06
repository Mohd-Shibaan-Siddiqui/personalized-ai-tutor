"""The LLM provider interface (ai-architecture § 2.6).

Code that needs the LLM depends on this Protocol, never on Ollama directly, so the
model, the runtime and mock mode are swapped by configuration (architecture AD-13).
"""

from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from typing import Protocol

from pydantic import BaseModel


@dataclass(frozen=True)
class GenerationOptions:
    """Set by the caller for every task; never left to the runtime's defaults."""

    temperature: float = 0.2
    num_ctx: int | None = None  # None = the configured LLM_NUM_CTX
    max_tokens: int | None = None
    system: str | None = None


@dataclass(frozen=True)
class GenerationResult:
    text: str
    model: str
    prompt_tokens: int
    completion_tokens: int
    latency_ms: int


@dataclass(frozen=True)
class StructuredResult[T: BaseModel]:
    value: T
    model: str
    prompt_tokens: int
    completion_tokens: int
    latency_ms: int
    attempts: int  # 1, or 2 if the first answer was invalid and the retry succeeded


@dataclass(frozen=True)
class ModelState:
    available: bool
    loaded: bool
    details: dict[str, int] = field(default_factory=dict)  # e.g. size, size_vram (bytes)


class LLMProvider(Protocol):
    @property
    def model_name(self) -> str: ...

    async def generate(self, prompt: str, options: GenerationOptions) -> GenerationResult: ...

    def stream(self, prompt: str, options: GenerationOptions) -> AsyncIterator[str]: ...

    async def generate_structured[T: BaseModel](
        self, prompt: str, schema: type[T], options: GenerationOptions
    ) -> StructuredResult[T]: ...

    async def state(self) -> ModelState: ...

    async def aclose(self) -> None: ...
