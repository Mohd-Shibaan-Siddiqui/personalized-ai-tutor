"""Deterministic fake embeddings for mock mode and tests: the same text always gives the
same unit-length 384-number vector, built from SHA-256 hashes. No model, no meaning.
"""

import hashlib
import math
import struct

from app.embeddings.provider import EMBEDDING_DIMENSIONS


class MockEmbeddingProvider:
    @property
    def model_name(self) -> str:
        return "mock-embeddings"

    @property
    def loaded(self) -> bool:
        return True

    @staticmethod
    def _vector(text: str) -> list[float]:
        numbers: list[float] = []
        counter = 0
        while len(numbers) < EMBEDDING_DIMENSIONS:
            digest = hashlib.sha256(f"{counter}:{text}".encode()).digest()
            # 8 unsigned 32-bit integers per digest, mapped to [-1, 1]
            numbers.extend(n / 2**31 - 1 for n in struct.unpack("<8I", digest))
            counter += 1
        vector = numbers[:EMBEDDING_DIMENSIONS]
        length = math.sqrt(sum(x * x for x in vector))
        return [x / length for x in vector]

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        return [self._vector(t) for t in texts]

    def embed_query(self, text: str) -> list[float]:
        return self._vector(text)


class NotLoadedEmbeddingProvider:
    """Live mode in Phase 1: the real model is not wired yet, and says so."""

    @property
    def model_name(self) -> str:
        return "BAAI/bge-small-en-v1.5"

    @property
    def loaded(self) -> bool:
        return False

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        raise NotImplementedError("real embeddings arrive in Phase 3")

    def embed_query(self, text: str) -> list[float]:
        raise NotImplementedError("real embeddings arrive in Phase 3")
