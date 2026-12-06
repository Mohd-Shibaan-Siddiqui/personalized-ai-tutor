"""The database connection pool (phase-2-plan P2-4): psycopg 3, async, as tutor_ai.

tutor_ai may read `processing_jobs` and `documents` and update only the worker's
columns of them (database-schema.md § 7); every other table is closed to it. All SQL
uses parameters (%(name)s), never string formatting.

Windows: psycopg's async mode needs the selector event loop. Start uvicorn with
`--loop asyncio:SelectorEventLoop` (the npm scripts and the E2E config do).
"""

import asyncio
import logging
from typing import Any

from psycopg import AsyncConnection
from psycopg.rows import DictRow, dict_row
from psycopg_pool import AsyncConnectionPool

log = logging.getLogger("app.db")

type Pool = AsyncConnectionPool[AsyncConnection[DictRow]]


def create_pool(url: str) -> Pool:
    """Created closed; `await pool.open(wait=False)` at startup. Connections are made in
    the background and retried, so a database that starts later is picked up.
    """
    kwargs: dict[str, Any] = {
        "autocommit": True,
        "row_factory": dict_row,
        # Never wait forever for one address. Use 127.0.0.1 rather than "localhost" in
        # DATABASE_URL: the async connect tries IPv6 (::1) first, and the database
        # container listens on IPv4 only, so that attempt only ends at this timeout.
        "connect_timeout": 10,
    }
    return AsyncConnectionPool(
        url,
        connection_class=AsyncConnection[DictRow],
        kwargs=kwargs,
        min_size=1,
        max_size=4,
        open=False,
        name="tutor_ai",
        timeout=10,  # waiting for a free connection
        check=AsyncConnectionPool.check_connection,  # drop connections the server closed
    )


async def database_reachable(pool: Pool, seconds: float = 2) -> bool:
    """For /health: can we run a query within `seconds`?"""
    try:
        async with asyncio.timeout(seconds), pool.connection(timeout=seconds) as conn:
            await conn.execute("SELECT 1")
        return True
    except Exception as error:
        log.warning("database check failed: %s", type(error).__name__)
        return False
