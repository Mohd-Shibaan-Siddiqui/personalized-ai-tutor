"""One error body for Node and Python (api-documentation § 4.1).

    {"error": {"code", "message", "details"?, "requestId"}}

`message` is always safe to show. Internal exception text and stack traces are only
logged, never returned.
"""

import logging
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.core.request_id import current_request_id
from app.schemas.common import ErrorBody, ErrorCode, ErrorDetail, FieldIssue

log = logging.getLogger("app.errors")


class AppError(Exception):
    """An expected failure with a stable code (api-documentation § 4.2 / § 8.1)."""

    def __init__(
        self,
        status: int,
        code: ErrorCode,
        message: str,
        *,
        details: list[FieldIssue] | dict[str, Any] | None = None,
        headers: dict[str, str] | None = None,
    ) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.details = details
        self.headers = headers


def error_response(
    status: int,
    code: ErrorCode,
    message: str,
    details: list[FieldIssue] | dict[str, Any] | None = None,
    headers: dict[str, str] | None = None,
) -> JSONResponse:
    body = ErrorBody(
        error=ErrorDetail(
            code=code, message=message, details=details, request_id=current_request_id()
        )
    )
    return JSONResponse(
        body.model_dump(by_alias=True, exclude_none=True), status_code=status, headers=headers
    )


def _field_path(location: tuple[int | str, ...]) -> str:
    # ("body", "userId") -> "userId"; ("query", "limit") -> "limit"
    parts = [str(p) for p in location if p not in ("body", "query", "path", "header")]
    return ".".join(parts) or "body"


def install_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(AppError)
    async def app_error(_: Request, exc: AppError) -> JSONResponse:
        return error_response(exc.status, exc.code, exc.message, exc.details, exc.headers)

    @app.exception_handler(RequestValidationError)
    async def validation_error(_: Request, exc: RequestValidationError) -> JSONResponse:
        issues = [
            FieldIssue(path=_field_path(tuple(e["loc"])), message=str(e["msg"]))
            for e in exc.errors()
        ]
        return error_response(400, "VALIDATION_FAILED", "Request body is invalid.", issues)

    @app.exception_handler(StarletteHTTPException)
    async def http_error(_: Request, exc: StarletteHTTPException) -> JSONResponse:
        if exc.status_code == 404:
            return error_response(404, "NOT_FOUND", "Not found.")
        if exc.status_code == 405:
            return error_response(405, "NOT_FOUND", "Method not allowed.")
        return error_response(exc.status_code, "INTERNAL", "Request failed.")

    @app.exception_handler(Exception)
    async def unexpected(_: Request, exc: Exception) -> JSONResponse:
        log.exception("unhandled error", exc_info=exc)
        return error_response(500, "INTERNAL", "Something went wrong.")
