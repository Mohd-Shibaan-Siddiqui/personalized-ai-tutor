"""X-Request-Id: Node forwards its request ID so one request can be followed through
both services' logs (api-documentation § 8.1). A missing or unsafe value is replaced.
"""

import logging
import re
import time
import uuid
from contextvars import ContextVar

from starlette.types import ASGIApp, Message, Receive, Scope, Send

HEADER = "x-request-id"
# Same rule as Node: letters, digits, . _ - and 8 to 64 characters (no log injection).
SAFE_ID = re.compile(r"^[A-Za-z0-9._-]{8,64}$")

_request_id: ContextVar[str] = ContextVar("request_id", default="-")
access_log = logging.getLogger("app.access")


def current_request_id() -> str:
    return _request_id.get()


class RequestIdMiddleware:
    """Plain ASGI middleware (also works for streaming responses)."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        incoming = dict(scope["headers"]).get(HEADER.encode(), b"").decode("latin-1")
        request_id = incoming if SAFE_ID.match(incoming) else str(uuid.uuid4())
        token = _request_id.set(request_id)
        started = time.perf_counter()
        status = 500

        async def send_with_id(message: Message) -> None:
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
                message.setdefault("headers", [])
                message["headers"].append((HEADER.encode(), request_id.encode()))
            await send(message)

        try:
            await self.app(scope, receive, send_with_id)
        finally:
            # One line per request; headers (and so the internal token) are never logged.
            access_log.info(
                "request",
                extra={
                    "method": scope["method"],
                    "path": scope["path"],
                    "status": status,
                    "durationMs": round((time.perf_counter() - started) * 1000),
                },
            )
            _request_id.reset(token)
