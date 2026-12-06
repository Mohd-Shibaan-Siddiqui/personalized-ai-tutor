"""Everything the routes and the worker need, built once at startup from the settings."""

from dataclasses import dataclass

from app.core.settings import Settings
from app.db.pool import Pool, create_pool
from app.embeddings.mock_embeddings import MockEmbeddingProvider, NotLoadedEmbeddingProvider
from app.embeddings.provider import EmbeddingProvider
from app.jobs.repository import JobRepository
from app.jobs.worker import Worker, default_worker_id
from app.llm.mock_provider import MockProvider
from app.llm.ollama_provider import OllamaProvider
from app.llm.provider import LLMProvider
from app.llm.scheduler import InferenceScheduler
from app.syllabus.extract import LlmSource, RuleSource, TopicSource
from app.syllabus.job import JOB_TYPE as SYLLABUS_EXTRACTION
from app.syllabus.job import SyllabusExtractionHandler


@dataclass
class Services:
    llm: LLMProvider
    embeddings: EmbeddingProvider
    scheduler: InferenceScheduler
    syllabus_source: TopicSource
    pool: Pool | None = None  # None: no DATABASE_URL (no worker, health "skipped")


def build_services(settings: Settings) -> Services:
    scheduler = InferenceScheduler(settings.max_interactive_queue)
    pool = create_pool(settings.database_url.get_secret_value()) if settings.database_url else None
    if settings.ai_mode == "mock":
        return Services(MockProvider(), MockEmbeddingProvider(), scheduler, RuleSource(), pool)
    llm = OllamaProvider(
        settings.ollama_base_url,
        settings.llm_model,
        settings.llm_num_ctx,
        settings.llm_timeout_seconds,
    )
    return Services(llm, NotLoadedEmbeddingProvider(), scheduler, LlmSource(llm, scheduler), pool)


def build_worker(settings: Settings, services: Services) -> Worker | None:
    if services.pool is None or not settings.worker_enabled:
        return None
    repository = JobRepository(services.pool, default_worker_id())
    handlers = {
        SYLLABUS_EXTRACTION: SyllabusExtractionHandler(
            repository, settings.storage_dir, services.syllabus_source
        ),
    }
    return Worker(
        repository,
        handlers,
        poll_seconds=settings.worker_poll_seconds,
        lease_minutes=settings.job_lease_minutes,
    )
