"""The job worker (ai-architecture § 3.2): an asyncio task in the same process.

Loop: re-queue jobs whose worker died (lease expired) → claim one PENDING job (FOR
UPDATE SKIP LOCKED, so two workers never get the same job) → run its handler → store
the result, or the error. Sleep `poll_seconds` when there is nothing to do.

How a job ends:
- handler returns       → SUCCEEDED with the result (and the document's page count).
- JobFailed             → FAILED at once: retrying can't help (scanned PDF, bad payload).
  The message is shown to the student, so it must be safe and helpful.
- JobStopped            → nothing is written: the student cancelled, or the lease was
  lost and another worker owns the job now.
- any other exception   → retried with back-off (30 s, then 2 min) up to max_attempts,
  then FAILED with a generic message. Details are logged, never stored or shown.
- the service stops     → the job is given back (PENDING) without counting the attempt.
"""

import asyncio
import contextlib
import logging
import os
import socket
import time
import uuid
from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass
from typing import Any

from app.jobs.repository import ClaimedJob, DocumentUpdate, JobRepository

log = logging.getLogger("app.worker")

GENERIC_FAILURE = "Something went wrong while processing this. Please try again."
CRASHED = "The processing stopped unexpectedly several times. Please try again later."
REQUEUE_EVERY_SECONDS = 60.0


class JobFailed(Exception):
    """Permanent failure with a student-safe message and a stable code."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


class JobStopped(Exception):
    """The job is no longer ours: cancelled by the student, or taken over."""


@dataclass(frozen=True)
class JobOutcome:
    result: dict[str, Any]
    document: DocumentUpdate | None = None


class JobContext:
    def __init__(self, job: ClaimedJob, repository: JobRepository) -> None:
        self.job = job
        self._repository = repository

    async def progress(self, percent: int) -> None:
        """Report progress (0–100), renew the lease, and stop if the job was cancelled."""
        if not await self._repository.progress(self.job.id, max(0, min(99, percent))):
            raise JobStopped


Handler = Callable[[JobContext], Awaitable[JobOutcome]]


def default_worker_id() -> str:
    return f"{socket.gethostname()}:{os.getpid()}:{uuid.uuid4().hex[:8]}"[:100]


class Worker:
    def __init__(
        self,
        repository: JobRepository,
        handlers: Mapping[str, Handler],
        *,
        poll_seconds: float = 2.0,
        lease_minutes: int = 15,
        retry_delays: tuple[float, ...] = (30.0, 120.0),
    ) -> None:
        self.repository = repository
        self.handlers = dict(handlers)
        self.poll_seconds = poll_seconds
        self.lease_minutes = lease_minutes
        self.retry_delays = retry_delays
        self._last_requeue: float | None = None  # None: check at the first loop

    async def run_forever(self) -> None:
        log.info("worker started", extra={"workerId": self.repository.worker_id})
        while True:
            try:
                worked = await self.run_once()
            except asyncio.CancelledError:
                raise
            except Exception:
                # Database down or similar: log, wait, try again. Never let the loop die.
                log.exception("worker loop error")
                worked = False
            if not worked:
                await asyncio.sleep(self.poll_seconds)

    async def run_once(self) -> bool:
        """Claim and run at most one job. True if a job was run."""
        await self._requeue_expired()
        job = await self.repository.claim(sorted(self.handlers))
        if job is None:
            return False
        await self._run(job)
        return True

    async def _requeue_expired(self) -> None:
        now = time.monotonic()
        if self._last_requeue is not None and now - self._last_requeue < REQUEUE_EVERY_SECONDS:
            return
        self._last_requeue = now
        for row in await self.repository.requeue_expired(self.lease_minutes, CRASHED):
            log.warning("expired job lease", extra={"jobId": str(row["id"]), "now": row["status"]})

    async def _run(self, job: ClaimedJob) -> None:
        started = time.perf_counter()
        info: dict[str, Any] = {
            "jobId": str(job.id),
            "jobType": job.job_type,
            "attempt": job.attempts,
        }
        log.info("job started", extra=info)
        try:
            outcome = await self.handlers[job.job_type](JobContext(job, self.repository))
        except asyncio.CancelledError:
            # Shutting down: hand the job back, shielded so the release itself finishes.
            with contextlib.suppress(Exception):
                await asyncio.shield(self.repository.release(job.id))
            log.info("job released on shutdown", extra=info)
            raise
        except JobStopped:
            log.info("job stopped (cancelled or taken over)", extra=info)
            return
        except JobFailed as failure:
            await self.repository.fail(job.id, failure.message, failure.code)
            log.info("job failed", extra={**info, "code": failure.code})
            return
        except Exception:
            delay = self.retry_delays[min(job.attempts, len(self.retry_delays)) - 1]
            status = await self.repository.retry_or_fail(job.id, GENERIC_FAILURE, delay)
            log.exception("job error", extra={**info, "now": status, "retryInSeconds": delay})
            return

        stored = await self.repository.succeed(
            job.id, outcome.result, outcome.document, job.user_id, job.document_id
        )
        info["durationMs"] = round((time.perf_counter() - started) * 1000)
        log.info("job succeeded" if stored else "job result discarded (cancelled)", extra=info)
