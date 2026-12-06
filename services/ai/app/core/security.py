"""Only the Node API may call this service: every route requires X-Internal-Token
(api-documentation § 8.1). The service also binds to 127.0.0.1 only.
"""

import hmac
from typing import Annotated

from fastapi import Depends, Request
from fastapi.security import APIKeyHeader

from app.core.errors import AppError
from app.core.settings import Settings

# auto_error=False: we raise our own error body instead of FastAPI's default 403.
internal_token_header = APIKeyHeader(
    name="X-Internal-Token",
    scheme_name="internalToken",
    description="Shared secret between the Node API and this service (AI_INTERNAL_TOKEN).",
    auto_error=False,
)


def require_internal_token(
    request: Request,
    given: Annotated[str | None, Depends(internal_token_header)],
) -> None:
    settings: Settings = request.app.state.settings
    expected = settings.ai_internal_token.get_secret_value().encode()
    # compare_digest takes the same time however many leading characters match, so the
    # response time can't be used to guess the token one character at a time.
    if not hmac.compare_digest((given or "").encode(), expected):
        raise AppError(401, "UNAUTHENTICATED", "Missing or invalid internal token.")
