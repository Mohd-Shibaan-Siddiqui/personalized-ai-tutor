from collections.abc import Iterator

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.settings import Settings
from app.main import create_app
from app.services import Services, build_services

TOKEN = "test-internal-token-0123456789abcdef"


def make_settings(**overrides: object) -> Settings:
    values: dict[str, object] = {"ai_mode": "mock", "ai_internal_token": TOKEN, **overrides}
    return Settings.model_validate(values)


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


@pytest.fixture
def settings() -> Settings:
    return make_settings()


@pytest.fixture
def app(settings: Settings) -> FastAPI:
    return create_app(settings, build_services(settings))


@pytest.fixture
def client(app: FastAPI) -> Iterator[TestClient]:
    with TestClient(app, headers={"X-Internal-Token": TOKEN}) as test_client:
        yield test_client


@pytest.fixture
def anonymous(app: FastAPI) -> Iterator[TestClient]:
    with TestClient(app) as test_client:
        yield test_client


def services_for(settings: Settings) -> Services:
    return build_services(settings)
