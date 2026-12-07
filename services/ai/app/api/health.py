from typing import Literal

from fastapi import APIRouter, Request, Response

from app.db.pool import database_reachable
from app.schemas.common import EmbeddingStatus, Health, ModelStatus, QueueStatus
from app.services import Services

router = APIRouter(tags=["Operations"])


@router.get(
    "/health",
    response_model=Health,
    summary="Is the AI service up, and is its model available?",
    responses={503: {"model": Health, "description": "Live mode and the model is unavailable"}},
)
async def health(request: Request, response: Response) -> Health:
    services: Services = request.app.state.services
    settings = request.app.state.settings
    state = await services.llm.state()
    interactive, background = services.scheduler.queue_sizes()
    healthy = state.available
    if services.pool is None:
        database: Literal["ok", "error", "skipped"] = "skipped"
    else:
        database = "ok" if await database_reachable(services.pool) else "error"
    # 503 only when the model is unavailable (Node's readiness rule). A database problem
    # stops background jobs, not answers: "degraded", still 200.
    response.status_code = 200 if healthy else 503
    return Health(
        status="ok" if healthy and database != "error" else "degraded",
        mode=settings.ai_mode,
        model=ModelStatus(
            name=services.llm.model_name, available=state.available, loaded=state.loaded
        ),
        embeddings=EmbeddingStatus(loaded=services.embeddings.loaded),
        database=database,
        queue=QueueStatus(interactive=interactive, background=background),
    )
