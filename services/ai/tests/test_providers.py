"""LLM providers: the mock builds schema-valid output for any schema; the Ollama
provider sends the right request, validates, retries once, and fails visibly.
"""

import json
from enum import Enum
from typing import Annotated, Any, Literal

import httpx
import pytest
from pydantic import BaseModel, Field

from app.core.errors import AppError
from app.embeddings.mock_embeddings import MockEmbeddingProvider
from app.llm.mock_provider import MockProvider
from app.llm.mock_values import MockSchemaError, build_example
from app.llm.ollama_provider import OllamaProvider
from app.llm.provider import GenerationOptions

# ── Example schemas, shaped like the real Phase 4/5 outputs ──────────────────


class Difficulty(Enum):
    EASY = "EASY"
    HARD = "HARD"


class Option(BaseModel):
    label: Literal["A", "B", "C", "D"]
    text: str = Field(min_length=1, max_length=200)


class McqQuestion(BaseModel):
    stem: str = Field(min_length=20)
    options: list[Option] = Field(min_length=4, max_length=4)
    correct: Literal["A", "B", "C", "D"]
    difficulty: Difficulty
    marks: int = Field(ge=1, le=10)
    confidence: float = Field(ge=0, le=1)
    tags: list[Annotated[str, Field(min_length=3)]] = []
    explanation: str | None = None


class DiagramNode(BaseModel):
    id: str = Field(examples=["n1"], pattern=r"^n\d+$")
    label: str = Field(max_length=40)


class Diagram(BaseModel):
    kind: Literal["flowchart", "concept_map"]
    nodes: list[DiagramNode] = Field(min_length=2)
    edges: list[tuple[str, str]]
    metadata: dict[str, int]


class Answer(BaseModel):
    answer: str
    score: int = Field(ge=0, le=5)


# ── Mock provider ─────────────────────────────────────────────────────────────


@pytest.mark.parametrize("schema", [McqQuestion, Diagram, Answer])
def test_mock_example_is_valid_for_schema(schema: type[BaseModel]) -> None:
    value = build_example(schema)
    assert isinstance(value, schema)
    schema.model_validate_json(value.model_dump_json())  # survives a JSON round trip


def test_mock_example_respects_constraints() -> None:
    question = build_example(McqQuestion)
    assert len(question.stem) >= 20
    assert len(question.options) == 4
    assert 1 <= question.marks <= 10
    assert 0 <= question.confidence <= 1
    assert all(len(tag) >= 3 for tag in question.tags)


def test_mock_uses_field_examples_and_is_deterministic() -> None:
    assert build_example(Diagram).nodes[0].id == "n1"
    assert build_example(McqQuestion) == build_example(McqQuestion)


def test_mock_refuses_pattern_without_example() -> None:
    class Code(BaseModel):
        value: str = Field(pattern=r"^[A-Z]{3}$")

    with pytest.raises(MockSchemaError, match="add examples"):
        build_example(Code)


@pytest.mark.anyio
async def test_mock_provider_text_stream_and_structured() -> None:
    provider = MockProvider()
    options = GenerationOptions()
    text = (await provider.generate("What is 3NF?", options)).text
    assert text == (await provider.generate("What is 3NF?", options)).text
    streamed = "".join([token async for token in provider.stream("What is 3NF?", options)])
    assert streamed == text
    result = await provider.generate_structured("make a quiz", McqQuestion, options)
    assert isinstance(result.value, McqQuestion)
    assert result.attempts == 1


def test_mock_embeddings_are_deterministic_unit_vectors() -> None:
    embeddings = MockEmbeddingProvider()
    a, b = embeddings.embed_documents(["normal forms", "normal forms"])
    assert a == b
    assert len(a) == 384
    assert abs(sum(x * x for x in a) - 1) < 1e-9
    assert embeddings.embed_query("joins") != a


# ── Ollama provider (Ollama replaced by httpx.MockTransport) ──────────────────


def chat_reply(content: str, **extra: Any) -> httpx.Response:
    body = {"message": {"role": "assistant", "content": content}, "done": True}
    body |= {"prompt_eval_count": 120, "eval_count": 30} | extra
    return httpx.Response(200, json=body)


def provider_with(handler: Any) -> OllamaProvider:
    return OllamaProvider("http://ollama.test", "qwen-test", 8192, 5, httpx.MockTransport(handler))


@pytest.mark.anyio
async def test_generate_sends_model_options_and_no_thinking() -> None:
    sent: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        sent.append(json.loads(request.content))
        return chat_reply("Third normal form removes transitive dependencies.")

    provider = provider_with(handler)
    options = GenerationOptions(temperature=0.6, max_tokens=400, system="You are a tutor.")
    result = await provider.generate("Explain 3NF", options)
    assert result.text.startswith("Third normal form")
    assert (result.prompt_tokens, result.completion_tokens) == (120, 30)
    body = sent[0]
    assert body["model"] == "qwen-test"
    assert body["stream"] is False
    assert body["think"] is False
    assert body["options"] == {"temperature": 0.6, "num_ctx": 8192, "num_predict": 400}
    assert body["messages"][0] == {"role": "system", "content": "You are a tutor."}
    assert "format" not in body


@pytest.mark.anyio
async def test_stream_yields_tokens_in_order() -> None:
    lines = [
        {"message": {"content": "Third "}, "done": False},
        {"message": {"content": "normal "}, "done": False},
        {"message": {"content": "form."}, "done": False},
        {"message": {"content": ""}, "done": True, "eval_count": 3},
    ]
    content = "\n".join(json.dumps(line) for line in lines).encode()
    provider = provider_with(lambda _: httpx.Response(200, content=content))
    tokens = [t async for t in provider.stream("Explain 3NF", GenerationOptions())]
    assert tokens == ["Third ", "normal ", "form."]


@pytest.mark.anyio
async def test_structured_sends_schema_and_validates() -> None:
    sent: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        sent.append(json.loads(request.content))
        return chat_reply('{"answer": "BCNF", "score": 4}')

    result = await provider_with(handler).generate_structured("grade", Answer, GenerationOptions())
    assert result.value == Answer(answer="BCNF", score=4)
    assert result.attempts == 1
    assert sent[0]["format"] == Answer.model_json_schema()
    # The rules are also in the prompt: the model can only follow what it can read.
    prompt = sent[0]["messages"][-1]["content"]
    assert json.dumps(Answer.model_json_schema(), separators=(",", ":")) in prompt


@pytest.mark.anyio
async def test_structured_retries_once_with_the_errors() -> None:
    prompts: list[str] = []
    replies = iter(['{"answer": "BCNF", "score": 9}', '{"answer": "BCNF", "score": 4}'])

    def handler(request: httpx.Request) -> httpx.Response:
        prompts.append(json.loads(request.content)["messages"][-1]["content"])
        return chat_reply(next(replies))

    result = await provider_with(handler).generate_structured("grade", Answer, GenerationOptions())
    assert result.value.score == 4
    assert result.attempts == 2
    assert result.completion_tokens == 60  # both attempts are counted
    assert "previous answer was invalid" in prompts[1]
    assert "score" in prompts[1]


@pytest.mark.anyio
async def test_structured_fails_visibly_after_two_invalid_answers() -> None:
    calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        return chat_reply("not json at all; __import__('os').system('rm -rf /')")

    with pytest.raises(AppError) as caught:
        await provider_with(handler).generate_structured("grade", Answer, GenerationOptions())
    assert calls == 2
    assert caught.value.code == "MODEL_OUTPUT_INVALID"


@pytest.mark.anyio
@pytest.mark.parametrize(
    ("handler", "reason"),
    [
        (
            lambda r: (_ for _ in ()).throw(httpx.ConnectError("refused", request=r)),
            "not reachable",
        ),
        (lambda r: (_ for _ in ()).throw(httpx.ReadTimeout("slow", request=r)), "timed out"),
        (lambda _: httpx.Response(404, json={"error": "model 'x' not found"}), "not pulled"),
        (lambda _: httpx.Response(500, json={"error": "boom"}), "HTTP 500"),
    ],
)
async def test_ollama_failures_become_model_unavailable(handler: Any, reason: str) -> None:
    with pytest.raises(AppError) as caught:
        await provider_with(handler).generate("hi", GenerationOptions())
    assert caught.value.status == 503
    assert caught.value.code == "MODEL_UNAVAILABLE"
    assert isinstance(caught.value.details, dict)
    assert reason in caught.value.details["reason"]
