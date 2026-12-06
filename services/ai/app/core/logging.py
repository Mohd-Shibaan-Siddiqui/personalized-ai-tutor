"""JSON logs with the request ID on every line. Secrets are never logged: the token is
a SecretStr, and request headers are not logged at all.
"""

import json
import logging
import sys
from datetime import UTC, datetime

from app.core.request_id import current_request_id


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        entry: dict[str, object] = {
            "time": datetime.fromtimestamp(record.created, UTC).isoformat(),
            "level": record.levelname.lower(),
            "logger": record.name,
            "requestId": current_request_id(),
            "msg": record.getMessage(),
        }
        for key in ("method", "path", "status", "durationMs", "priority", "waitMs"):
            if hasattr(record, key):
                entry[key] = getattr(record, key)
        if record.exc_info:
            entry["error"] = self.formatException(record.exc_info)
        return json.dumps(entry, ensure_ascii=False)


def configure_logging(level: str) -> None:
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(JsonFormatter())
    root = logging.getLogger()
    root.handlers[:] = [handler]
    root.setLevel(level.upper())
    # uvicorn's access log would duplicate ours (and has no request ID).
    logging.getLogger("uvicorn.access").disabled = True
