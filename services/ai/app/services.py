"""Everything the routes need, built once at startup from the settings."""

from dataclasses import dataclass

from app.core.settings import Settings
from app.embeddings.mock_embeddings import MockEmbeddingProvider, NotLoadedEmbeddingProvider
from app.embeddings.provider import EmbeddingProvider
from app.llm.mock_provider import MockProvider
from app.llm.ollama_provider import OllamaProvider
from app.llm.provider import LLMProvider
from app.llm.scheduler import InferenceScheduler


@dataclass
class Services:
    llm: LLMProvider
    embeddings: EmbeddingProvider
    scheduler: InferenceScheduler


def build_services(settings: Settings) -> Services:
    scheduler = InferenceScheduler(settings.max_interactive_queue)
    if settings.ai_mode == "mock":
        return Services(MockProvider(), MockEmbeddingProvider(), scheduler)
    llm = OllamaProvider(
        settings.ollama_base_url,
        settings.llm_model,
        settings.llm_num_ctx,
        settings.llm_timeout_seconds,
    )
    return Services(llm, NotLoadedEmbeddingProvider(), scheduler)
