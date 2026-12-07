import httpx
from fastapi.testclient import TestClient

from app.embeddings.mock_embeddings import NotLoadedEmbeddingProvider
from app.llm.ollama_provider import OllamaProvider
from app.llm.scheduler import InferenceScheduler
from app.main import create_app
from app.services import Services
from app.syllabus.extract import LlmSource
from tests.conftest import TOKEN, make_settings


def test_mock_mode_health(client: TestClient) -> None:
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {
        "status": "ok",
        "mode": "mock",
        "model": {"name": "mock", "available": True, "loaded": True},
        "embeddings": {"loaded": True},
        "database": "skipped",
        "queue": {"interactive": 0, "background": 0},
    }


def _live_client(handler: httpx.MockTransport) -> TestClient:
    settings = make_settings(ai_mode="live", llm_model="qwen3:4b-instruct-2507-q4_K_M")
    llm = OllamaProvider("http://ollama.test", settings.llm_model, 8192, 5, transport=handler)
    scheduler = InferenceScheduler(3)
    services = Services(llm, NotLoadedEmbeddingProvider(), scheduler, LlmSource(llm, scheduler))
    return TestClient(create_app(settings, services), headers={"X-Internal-Token": TOKEN})


def test_live_mode_model_pulled_and_loaded() -> None:
    def ollama(request: httpx.Request) -> httpx.Response:
        model = {"name": "qwen3:4b-instruct-2507-q4_K_M", "size": 4_000_000_000, "size_vram": 0}
        return httpx.Response(200, json={"models": [model]})

    with _live_client(httpx.MockTransport(ollama)) as client:
        body = client.get("/health").json()
    assert body["status"] == "ok"
    assert body["mode"] == "live"
    assert body["model"] == {
        "name": "qwen3:4b-instruct-2507-q4_K_M",
        "available": True,
        "loaded": True,
    }
    assert body["embeddings"] == {"loaded": False}


def test_live_mode_model_missing_is_degraded_503() -> None:
    with _live_client(httpx.MockTransport(lambda _: httpx.Response(200, json={"models": []}))) as c:
        response = c.get("/health")
    assert response.status_code == 503
    assert response.json()["status"] == "degraded"
    assert response.json()["model"]["available"] is False


def test_live_mode_ollama_down_is_degraded_503() -> None:
    def refuse(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("connection refused", request=request)

    with _live_client(httpx.MockTransport(refuse)) as client:
        response = client.get("/health")
    assert response.status_code == 503
    assert response.json()["model"] == {
        "name": "qwen3:4b-instruct-2507-q4_K_M",
        "available": False,
        "loaded": False,
    }


def test_live_mode_loads_the_model_at_startup() -> None:
    seen: list[str] = []

    def ollama(request: httpx.Request) -> httpx.Response:
        seen.append(f"{request.method} {request.url.path} {request.content.decode()}")
        return httpx.Response(200, json={"models": []})

    with _live_client(httpx.MockTransport(ollama)) as client:
        client.get("/health")
    assert 'POST /api/generate {"model":"qwen3:4b-instruct-2507-q4_K_M"}' in seen
