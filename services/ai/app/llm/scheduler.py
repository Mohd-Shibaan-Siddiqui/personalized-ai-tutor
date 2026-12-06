"""The inference scheduler (ai-architecture § 3.1, architecture AD-8).

There is ONE model and it generates ONE answer at a time, so every LLM call waits for
the single slot. Waiting calls are served by priority, then in arrival order:

    0 INTERACTIVE       a student is waiting (chat, lesson section, hint)
    1 SHORT_BACKGROUND  one answer evaluation, a small quiz
    2 BATCH             syllabus/PYQ extraction, bulk generation (one step per call)

Background jobs take the slot one step at a time, so an interactive request waits for
at most one step, never for a whole 10-minute job. If too many interactive requests
are already waiting, new ones get 503 AI_BUSY with Retry-After instead of a long hang.

    async with scheduler.slot(Priority.INTERACTIVE):
        result = await llm.generate(...)
"""

import asyncio
import heapq
import itertools
import logging
import time
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from enum import IntEnum

from app.core.errors import AppError

log = logging.getLogger("app.scheduler")

RETRY_AFTER_SECONDS = 10


class Priority(IntEnum):
    INTERACTIVE = 0
    SHORT_BACKGROUND = 1
    BATCH = 2


class InferenceScheduler:
    def __init__(self, max_interactive_waiting: int) -> None:
        self._max_interactive_waiting = max_interactive_waiting
        self._busy = False
        # Heap of (priority, arrival number, future). The future is resolved when the
        # slot is handed to that waiter.
        self._waiting: list[tuple[int, int, asyncio.Future[None]]] = []
        self._arrivals = itertools.count()

    def waiting(self, priority: Priority) -> int:
        return sum(1 for p, _, f in self._waiting if p == priority and not f.done())

    def queue_sizes(self) -> tuple[int, int]:
        """(interactive, background) requests waiting, for /health."""
        interactive = self.waiting(Priority.INTERACTIVE)
        background = sum(1 for p, _, f in self._waiting if p > 0 and not f.done())
        return interactive, background

    @asynccontextmanager
    async def slot(self, priority: Priority) -> AsyncIterator[None]:
        started = time.perf_counter()
        await self._acquire(priority)
        log.debug(
            "inference slot acquired",
            extra={
                "priority": priority.name,
                "waitMs": round((time.perf_counter() - started) * 1000),
            },
        )
        try:
            yield
        finally:
            self._release()

    async def _acquire(self, priority: Priority) -> None:
        if not self._busy and not self._waiting:
            self._busy = True
            return
        if (
            priority == Priority.INTERACTIVE
            and self.waiting(Priority.INTERACTIVE) >= self._max_interactive_waiting
        ):
            raise AppError(
                503,
                "AI_BUSY",
                "The tutor is busy. Please try again in a few seconds.",
                headers={"Retry-After": str(RETRY_AFTER_SECONDS)},
            )
        future: asyncio.Future[None] = asyncio.get_running_loop().create_future()
        heapq.heappush(self._waiting, (priority, next(self._arrivals), future))
        try:
            await future
        except asyncio.CancelledError:
            # Cancelled (e.g. the client disconnected). If the slot was handed to us in
            # the same moment, pass it on; otherwise _release skips our cancelled entry.
            if future.done() and not future.cancelled():
                self._release()
            raise

    def _release(self) -> None:
        while self._waiting:
            _, _, future = heapq.heappop(self._waiting)
            if not future.done():
                future.set_result(None)  # the slot moves straight to the next waiter
                return
        self._busy = False
