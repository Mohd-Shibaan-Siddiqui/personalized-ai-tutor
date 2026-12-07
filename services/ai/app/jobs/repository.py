"""SQL for the job worker, as tutor_ai (ai-architecture § 3.2, database-schema.md § 7).

Every write after the claim says `WHERE status = 'RUNNING' AND locked_by = <this
worker>`. So when the student cancels (Node sets CANCELLED) or the lease expired and
another worker took the job, our write changes nothing: a late result can never
overwrite a cancel or someone else's run. Callers see that as "0 rows" → JobStopped.
"""

from dataclasses import dataclass
from typing import Any
from uuid import UUID

from psycopg.types.json import Jsonb

from app.db.pool import Pool

# Like the claim query tested in apps/api/tests/db/academic-structure.test.ts, plus: only
# job types this worker can run (so an older worker leaves newer job types alone), and a
# tie-break on created_at.
CLAIM = """
UPDATE processing_jobs
   SET status = 'RUNNING', attempts = attempts + 1, progress = 0,
       locked_at = now(), locked_by = %(worker)s,
       started_at = coalesce(started_at, now()), updated_at = now()
 WHERE id = (SELECT id FROM processing_jobs
              WHERE status = 'PENDING' AND run_after <= now()
                AND job_type::text = ANY(%(types)s)
              ORDER BY run_after, created_at
              LIMIT 1
              FOR UPDATE SKIP LOCKED)
RETURNING id, user_id, job_type::text AS job_type, document_id, payload, attempts,
          max_attempts
"""

# Also the heartbeat: a job that reports progress keeps its lease.
PROGRESS = """
UPDATE processing_jobs SET progress = %(progress)s, locked_at = now(), updated_at = now()
 WHERE id = %(id)s AND status = 'RUNNING' AND locked_by = %(worker)s
"""

SUCCEED = """
UPDATE processing_jobs
   SET status = 'SUCCEEDED', result = %(result)s, progress = 100, error_message = NULL,
       finished_at = now(), locked_at = NULL, locked_by = NULL, updated_at = now()
 WHERE id = %(id)s AND status = 'RUNNING' AND locked_by = %(worker)s
"""

FAIL = """
UPDATE processing_jobs
   SET status = 'FAILED', error_message = %(message)s, result = %(result)s,
       finished_at = now(), locked_at = NULL, locked_by = NULL, updated_at = now()
 WHERE id = %(id)s AND status = 'RUNNING' AND locked_by = %(worker)s
"""

# A failure that may pass (model not loaded, database blip): try again later, unless
# this was the last attempt.
RETRY_OR_FAIL = """
UPDATE processing_jobs
   SET status = (CASE WHEN attempts < max_attempts THEN 'PENDING' ELSE 'FAILED' END)::"JobStatus",
       run_after = CASE WHEN attempts < max_attempts
                        THEN now() + make_interval(secs => %(delay)s) ELSE run_after END,
       finished_at = CASE WHEN attempts < max_attempts THEN NULL ELSE now() END,
       error_message = %(message)s, locked_at = NULL, locked_by = NULL, updated_at = now()
 WHERE id = %(id)s AND status = 'RUNNING' AND locked_by = %(worker)s
RETURNING status::text AS status
"""

# Shutdown in the middle of a job: give it back at once. The attempt is not counted,
# because the job didn't fail.
RELEASE = """
UPDATE processing_jobs
   SET status = 'PENDING', attempts = greatest(attempts - 1, 0), run_after = now(),
       locked_at = NULL, locked_by = NULL, updated_at = now()
 WHERE id = %(id)s AND status = 'RUNNING' AND locked_by = %(worker)s
"""

# A worker that crashed leaves its job RUNNING; after the lease it is re-queued (or
# failed, if it has used all its attempts).
REQUEUE_EXPIRED = """
UPDATE processing_jobs
   SET status = (CASE WHEN attempts < max_attempts THEN 'PENDING' ELSE 'FAILED' END)::"JobStatus",
       error_message = CASE WHEN attempts < max_attempts THEN error_message
                            ELSE %(message)s END,
       finished_at = CASE WHEN attempts < max_attempts THEN NULL ELSE now() END,
       run_after = now(), locked_at = NULL, locked_by = NULL, updated_at = now()
 WHERE status = 'RUNNING' AND locked_at < now() - make_interval(mins => %(minutes)s)
RETURNING id, status::text AS status
"""

DOCUMENT = """
SELECT id, user_id, subject_id, doc_type::text AS doc_type, storage_key, mime_type
  FROM documents WHERE id = %(id)s
"""

DOCUMENT_PROCESSED = """
UPDATE documents
   SET page_count = %(page_count)s, extraction_method = %(method)s::"ExtractionMethod",
       updated_at = now()
 WHERE id = %(id)s AND user_id = %(user_id)s
"""


@dataclass(frozen=True)
class ClaimedJob:
    id: UUID
    user_id: UUID
    job_type: str
    document_id: UUID | None
    payload: Any
    attempts: int
    max_attempts: int


@dataclass(frozen=True)
class StoredDocument:
    id: UUID
    user_id: UUID
    subject_id: UUID | None
    doc_type: str
    storage_key: str
    mime_type: str


@dataclass(frozen=True)
class DocumentUpdate:
    page_count: int
    extraction_method: str  # "TEXT_LAYER" (OCR arrives in Phase 3)


class JobRepository:
    def __init__(self, pool: Pool, worker_id: str) -> None:
        self.pool = pool
        self.worker_id = worker_id

    async def claim(self, job_types: list[str]) -> ClaimedJob | None:
        async with self.pool.connection() as conn:
            cursor = await conn.execute(CLAIM, {"worker": self.worker_id, "types": job_types})
            row = await cursor.fetchone()
        return ClaimedJob(**row) if row else None

    async def progress(self, job_id: UUID, percent: int) -> bool:
        """False: the job is no longer ours (cancelled, or taken over)."""
        return await self._write(PROGRESS, {"id": job_id, "progress": percent})

    async def succeed(
        self,
        job_id: UUID,
        result: dict[str, Any],
        document: DocumentUpdate | None,
        user_id: UUID,
        document_id: UUID | None,
    ) -> bool:
        """The result and the document's facts in ONE transaction: both or neither."""
        async with self.pool.connection() as conn, conn.transaction():
            cursor = await conn.execute(
                SUCCEED, {"id": job_id, "worker": self.worker_id, "result": Jsonb(result)}
            )
            if cursor.rowcount != 1:
                return False
            if document is not None and document_id is not None:
                await conn.execute(
                    DOCUMENT_PROCESSED,
                    {
                        "id": document_id,
                        "user_id": user_id,
                        "page_count": document.page_count,
                        "method": document.extraction_method,
                    },
                )
        return True

    async def fail(self, job_id: UUID, message: str, code: str) -> bool:
        # The stable code goes into `result`, so Node/the UI can react to it (for
        # example offer "add topics by hand" for a scanned syllabus).
        result = Jsonb({"error": {"code": code, "message": message}})
        return await self._write(FAIL, {"id": job_id, "message": message, "result": result})

    async def retry_or_fail(self, job_id: UUID, message: str, delay_seconds: float) -> str | None:
        async with self.pool.connection() as conn:
            cursor = await conn.execute(
                RETRY_OR_FAIL,
                {
                    "id": job_id,
                    "worker": self.worker_id,
                    "message": message,
                    "delay": delay_seconds,
                },
            )
            row = await cursor.fetchone()
        return str(row["status"]) if row else None

    async def release(self, job_id: UUID) -> bool:
        return await self._write(RELEASE, {"id": job_id})

    async def requeue_expired(self, lease_minutes: int, message: str) -> list[dict[str, Any]]:
        async with self.pool.connection() as conn:
            cursor = await conn.execute(
                REQUEUE_EXPIRED, {"minutes": lease_minutes, "message": message}
            )
            return list(await cursor.fetchall())

    async def document(self, document_id: UUID) -> StoredDocument | None:
        async with self.pool.connection() as conn:
            cursor = await conn.execute(DOCUMENT, {"id": document_id})
            row = await cursor.fetchone()
        return StoredDocument(**row) if row else None

    async def _write(self, sql: str, params: dict[str, Any]) -> bool:
        async with self.pool.connection() as conn:
            cursor = await conn.execute(sql, {**params, "worker": self.worker_id})
            return cursor.rowcount == 1
