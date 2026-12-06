import asyncio
from collections.abc import AsyncIterator, Iterator
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.settings import Settings
from app.db.pool import Pool, create_pool
from app.main import create_app
from app.services import Services, build_services
from tests.db import DatabaseUrls, SetupDb, database_urls_or_skip, open_setup_db

TOKEN = "test-internal-token-0123456789abcdef"
# psycopg's async mode can't use Windows' default (Proactor) loop; same as production.
LOOP: dict[str, object] = {"loop_factory": asyncio.SelectorEventLoop}


def make_settings(**overrides: object) -> Settings:
    # Settings also reads services/ai/.env, whose DATABASE_URL is the DEVELOPMENT database.
    # Tests must never touch it: no database unless a test passes the test database's URL.
    values: dict[str, object] = {
        "ai_mode": "mock",
        "ai_internal_token": TOKEN,
        "database_url": None,
        **overrides,
    }
    return Settings.model_validate(values)


@pytest.fixture
def anyio_backend() -> tuple[str, dict[str, object]]:
    return ("asyncio", LOOP)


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


# ── Database (the shared TEST database, ai_tutor_test) ─────────────────────────


@pytest.fixture(scope="session")
def database_urls() -> DatabaseUrls:
    return database_urls_or_skip()


@pytest.fixture
def setup_db(database_urls: DatabaseUrls) -> Iterator[SetupDb]:
    """tutor_app connection to create rows; removes what the tests made, before and after."""
    with open_setup_db(database_urls) as db:
        yield db


@pytest.fixture
async def pool(database_urls: DatabaseUrls) -> AsyncIterator[Pool]:
    """The code under test connects as tutor_ai, exactly like the running service."""
    assert database_urls.test_database_url
    connection_pool = create_pool(database_urls.test_database_url)
    await connection_pool.open(wait=True, timeout=10)
    try:
        yield connection_pool
    finally:
        await connection_pool.close()


@pytest.fixture
def storage_dir(tmp_path: Path) -> Path:
    folder = tmp_path / "storage"
    folder.mkdir()
    return folder
