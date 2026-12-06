"""The inference scheduler: one call at a time, interactive first, busy limit.

Every test runs under a 2-second limit: a broken scheduler usually DEADLOCKS rather
than raising, and a test should then fail quickly instead of hanging CI.
"""

import asyncio

import pytest

from app.core.errors import AppError
from app.llm.scheduler import InferenceScheduler, Priority


async def _settle() -> None:
    for _ in range(5):
        await asyncio.sleep(0)


async def _test_one_at_a_time_and_interactive_jumps_the_queue() -> None:
    scheduler = InferenceScheduler(max_interactive_waiting=3)
    order: list[str] = []
    running = 0
    max_running = 0
    release_first = asyncio.Event()

    async def job(name: str, priority: Priority, hold: asyncio.Event | None = None) -> None:
        nonlocal running, max_running
        async with scheduler.slot(priority):
            running += 1
            max_running = max(max_running, running)
            order.append(name)
            if hold:
                await hold.wait()
            await asyncio.sleep(0)
            running -= 1

    first = asyncio.create_task(job("batch-1", Priority.BATCH, release_first))
    await _settle()
    # While batch-1 runs, more work arrives: background first, interactive last.
    tasks = [
        asyncio.create_task(job("batch-2", Priority.BATCH)),
        asyncio.create_task(job("eval-1", Priority.SHORT_BACKGROUND)),
        asyncio.create_task(job("chat-1", Priority.INTERACTIVE)),
        asyncio.create_task(job("chat-2", Priority.INTERACTIVE)),
    ]
    await _settle()
    assert scheduler.queue_sizes() == (2, 2)
    release_first.set()
    await asyncio.gather(first, *tasks)

    assert order == ["batch-1", "chat-1", "chat-2", "eval-1", "batch-2"]
    assert max_running == 1
    assert scheduler.queue_sizes() == (0, 0)


async def _test_too_many_waiting_interactive_requests_get_ai_busy() -> None:
    scheduler = InferenceScheduler(max_interactive_waiting=2)
    hold = asyncio.Event()

    async def job(priority: Priority) -> None:
        async with scheduler.slot(priority):
            await hold.wait()

    tasks = [asyncio.create_task(job(Priority.INTERACTIVE)) for _ in range(3)]  # 1 runs, 2 wait
    background = asyncio.create_task(job(Priority.BATCH))  # background is never refused
    await _settle()
    with pytest.raises(AppError) as caught:
        async with scheduler.slot(Priority.INTERACTIVE):
            pass
    assert caught.value.code == "AI_BUSY"
    assert caught.value.status == 503
    assert caught.value.headers == {"Retry-After": "10"}
    hold.set()
    await asyncio.gather(*tasks, background)


async def _test_a_cancelled_waiter_does_not_block_the_queue() -> None:
    scheduler = InferenceScheduler(max_interactive_waiting=3)
    hold = asyncio.Event()
    finished: list[str] = []

    async def job(name: str) -> None:
        async with scheduler.slot(Priority.INTERACTIVE):
            await hold.wait()
            finished.append(name)

    running = asyncio.create_task(job("a"))
    await _settle()
    abandoned = asyncio.create_task(job("b"))  # e.g. the student closed the page
    waiting = asyncio.create_task(job("c"))
    await _settle()
    abandoned.cancel()
    await _settle()
    hold.set()
    await asyncio.gather(running, waiting)
    assert abandoned.cancelled()
    assert finished == ["a", "c"]
    assert scheduler.queue_sizes() == (0, 0)
    # The slot is free again afterwards.
    async with scheduler.slot(Priority.BATCH):
        pass


async def _test_an_error_inside_the_slot_releases_it() -> None:
    scheduler = InferenceScheduler(max_interactive_waiting=3)
    with pytest.raises(RuntimeError):
        async with scheduler.slot(Priority.INTERACTIVE):
            raise RuntimeError("model crashed")
    async with asyncio.timeout(1):
        async with scheduler.slot(Priority.INTERACTIVE):
            pass


@pytest.mark.anyio
async def test_one_at_a_time_and_interactive_jumps_the_queue() -> None:
    async with asyncio.timeout(2):
        await _test_one_at_a_time_and_interactive_jumps_the_queue()


@pytest.mark.anyio
async def test_too_many_waiting_interactive_requests_get_ai_busy() -> None:
    async with asyncio.timeout(2):
        await _test_too_many_waiting_interactive_requests_get_ai_busy()


@pytest.mark.anyio
async def test_a_cancelled_waiter_does_not_block_the_queue() -> None:
    async with asyncio.timeout(2):
        await _test_a_cancelled_waiter_does_not_block_the_queue()


@pytest.mark.anyio
async def test_an_error_inside_the_slot_releases_it() -> None:
    async with asyncio.timeout(2):
        await _test_an_error_inside_the_slot_releases_it()
