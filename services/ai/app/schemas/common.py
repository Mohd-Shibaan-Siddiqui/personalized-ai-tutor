"""Shapes shared by every endpoint. JSON is camelCase like the Node API: fields are
snake_case in Python and get camelCase aliases (request_id -> requestId).
"""

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict
from pydantic.alias_generators import to_camel


class CamelModel(BaseModel):
    model_config = ConfigDict(
        alias_generator=to_camel,
        validate_by_name=True,
        validate_by_alias=True,
        serialize_by_alias=True,
        extra="forbid",  # unknown fields are rejected, like Node's strict schemas
    )


# Python's error codes (api-documentation § 8.1) plus the shared ones it can return.
ErrorCode = Literal[
    "VALIDATION_FAILED",
    "UNAUTHENTICATED",
    "NOT_FOUND",
    "MODEL_UNAVAILABLE",
    "AI_BUSY",
    "MODEL_OUTPUT_INVALID",
    "INPUT_TOO_LARGE",
    "INTERNAL",
]


class FieldIssue(CamelModel):
    path: str
    message: str


class ErrorDetail(CamelModel):
    code: ErrorCode
    message: str
    details: list[FieldIssue] | dict[str, Any] | None = None
    request_id: str


class ErrorBody(CamelModel):
    error: ErrorDetail


class Usage(CamelModel):
    prompt_tokens: int
    completion_tokens: int


class GenerationInfo(CamelModel):
    """Sent with every generation response and stored by Node (api-documentation § 8.2)."""

    model: str
    prompt_version: str
    latency_ms: int
    usage: Usage


class ModelStatus(CamelModel):
    name: str
    available: bool  # Ollama reachable and the model pulled
    loaded: bool  # currently in memory (Ollama unloads it after OLLAMA_KEEP_ALIVE)


class EmbeddingStatus(CamelModel):
    loaded: bool


class QueueStatus(CamelModel):
    interactive: int
    background: int


class Health(CamelModel):
    status: Literal["ok", "degraded"]
    mode: Literal["live", "mock"]
    model: ModelStatus
    embeddings: EmbeddingStatus
    # "skipped" until Phase 3 gives this service database work (phase-1-plan § 9).
    database: Literal["ok", "error", "skipped"]
    queue: QueueStatus
