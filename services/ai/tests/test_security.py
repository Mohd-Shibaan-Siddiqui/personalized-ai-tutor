"""Every route requires X-Internal-Token; errors use the shared error body."""

import json
import logging

import pytest
from fastapi.testclient import TestClient

from app.core.settings import Settings
from tests.conftest import TOKEN, make_settings


def test_health_without_token_is_401(anonymous: TestClient) -> None:
    response = anonymous.get("/health")
    assert response.status_code == 401
    body = response.json()
    assert body["error"]["code"] == "UNAUTHENTICATED"
    assert body["error"]["requestId"] == response.headers["x-request-id"]


def test_wrong_token_is_401(anonymous: TestClient) -> None:
    response = anonymous.get("/health", headers={"X-Internal-Token": TOKEN[:-1] + "X"})
    assert response.status_code == 401


def test_correct_token_is_200(client: TestClient) -> None:
    assert client.get("/health").status_code == 200


def test_no_public_docs_pages(client: TestClient) -> None:
    for path in ("/docs", "/redoc", "/openapi.json"):
        assert client.get(path).status_code == 404, path


def test_unknown_route_uses_error_body(client: TestClient) -> None:
    body = client.get("/nope").json()
    assert body["error"]["code"] == "NOT_FOUND"
    assert set(body["error"]) == {"code", "message", "requestId"}


def test_safe_request_id_is_kept_and_unsafe_one_replaced(client: TestClient) -> None:
    kept = client.get("/health", headers={"X-Request-Id": "node-req-12345"})
    assert kept.headers["x-request-id"] == "node-req-12345"
    replaced = client.get("/health", headers={"X-Request-Id": "bad id\nwith newline"})
    assert replaced.headers["x-request-id"] != "bad id\nwith newline"
    assert len(replaced.headers["x-request-id"]) == 36  # a fresh UUID


def test_token_must_be_long() -> None:
    with pytest.raises(ValueError, match="ai_internal_token"):
        make_settings(ai_internal_token="short")


def test_token_is_not_printed_or_logged(
    settings: Settings, client: TestClient, caplog: pytest.LogCaptureFixture
) -> None:
    assert TOKEN not in repr(settings)
    assert TOKEN not in str(settings.model_dump())
    with caplog.at_level(logging.INFO):
        client.get("/health")
        client.get("/health", headers={"X-Internal-Token": "wrong-token-value-123456789012345"})
    logged = "\n".join(r.getMessage() + json.dumps(r.__dict__, default=str) for r in caplog.records)
    assert TOKEN not in logged
    assert "wrong-token-value" not in logged
