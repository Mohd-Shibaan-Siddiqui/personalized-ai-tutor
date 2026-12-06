"""The AI service: an internal FastAPI app that only the Node API calls.

Run (from services/ai):
    uv run uvicorn app.main:create_app --factory --host 127.0.0.1 --port 8000

`--factory` builds the app when the server starts, so importing this module (tests,
the OpenAPI export) has no side effects and needs no environment.
"""

import asyncio
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

from fastapi import Depends, FastAPI

from app.api import health
from app.core.errors import install_error_handlers
from app.core.logging import configure_logging
from app.core.request_id import RequestIdMiddleware
from app.core.security import require_internal_token
from app.core.settings import Settings, get_settings
from app.llm.ollama_provider import OllamaProvider
from app.schemas.common import ErrorBody
from app.services import Services, build_services

VERSION = "0.1.0"
log = logging.getLogger("app.main")


async def _warm_up(llm: OllamaProvider) -> None:
    try:
        await llm.warm_up()
        log.info("model %s loaded", llm.model_name)
    except Exception as error:  # not fatal: /health reports the model state
        log.warning("model warm-up failed: %s", type(error).__name__)


def create_app(settings: Settings | None = None, services: Services | None = None) -> FastAPI:
    settings = settings or get_settings()
    services = services or build_services(settings)
    configure_logging(settings.log_level)

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        warm_up = None
        if isinstance(services.llm, OllamaProvider):
            # In the background: the service answers /health while the model loads.
            warm_up = asyncio.create_task(_warm_up(services.llm))
        yield
        if warm_up:
            warm_up.cancel()
        await services.llm.aclose()

    app = FastAPI(
        title="AI Tutor internal AI service",
        version=VERSION,
        description=(
            "Called only by the Node API (X-Internal-Token). Generated contract: "
            "packages/contracts/ai.openapi.json. Conventions: docs/api-documentation.md § 8."
        ),
        lifespan=lifespan,
        # Every route requires the internal token, /health included.
        dependencies=[Depends(require_internal_token)],
        # No public docs pages: the contract is exported by scripts/export_openapi.py.
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
    )
    app.state.settings = settings
    app.state.services = services
    app.add_middleware(RequestIdMiddleware)
    install_error_handlers(app)
    # Documented for every route, so the generated contract types the error body too.
    errors: dict[int | str, dict[str, Any]] = {
        401: {"model": ErrorBody, "description": "Missing or invalid X-Internal-Token"}
    }
    app.include_router(health.router, responses=errors)
    return app
