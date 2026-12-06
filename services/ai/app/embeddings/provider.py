"""The embedding provider interface (ai-architecture § 2.6). The real model
(BAAI/bge-small-en-v1.5, 384 dimensions) is wired in Phase 3.
"""

from typing import Protocol

EMBEDDING_DIMENSIONS = 384


class EmbeddingProvider(Protocol):
    @property
    def model_name(self) -> str: ...

    @property
    def loaded(self) -> bool: ...

    def embed_documents(self, texts: list[str]) -> list[list[float]]: ...

    def embed_query(self, text: str) -> list[float]: ...
