"""Configuration from environment variables (and services/ai/.env).

Invalid configuration stops the service at startup with a clear message, instead of
failing later in the middle of a request (phase-1-plan P1-12).
"""

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

# services/ai/app/core/settings.py -> the repository root. Node's default is the same
# folder (apps/api/src/config/env.ts), so both services find the uploads without setup.
REPO_ROOT = Path(__file__).resolve().parents[4]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        env_ignore_empty=True,  # DATABASE_URL= (empty) means "not set"
    )

    ai_mode: Literal["live", "mock"] = "mock"
    # SecretStr: printing or logging the settings shows '**********', not the token.
    ai_internal_token: SecretStr = Field(min_length=32)
    log_level: Literal["debug", "info", "warning", "error"] = "info"

    ollama_base_url: str = "http://127.0.0.1:11434"
    llm_model: str = "qwen3:4b-instruct-2507-q4_K_M"
    llm_num_ctx: int = Field(default=8192, ge=1024, le=32768)
    # Generation can take a while on a laptop; this is the HTTP timeout per Ollama call.
    llm_timeout_seconds: float = Field(default=120, gt=0)
    max_interactive_queue: int = Field(default=3, ge=0)

    # PostgreSQL as the restricted tutor_ai role (architecture AD-4). Not set: the job
    # worker is off and /health reports database "skipped" (fine for UI work).
    database_url: SecretStr | None = None
    # Uploaded files, written by Node and only READ here. Use an absolute path if you
    # change it: a relative one is resolved from the folder the service starts in.
    storage_dir: Path = REPO_ROOT / "storage"
    worker_enabled: bool = True
    # How long the worker sleeps when no job is waiting (ai-architecture § 3.2).
    worker_poll_seconds: float = Field(default=2, gt=0)
    # A RUNNING job whose worker hasn't reported for this long is treated as crashed.
    job_lease_minutes: int = Field(default=15, ge=1, le=240)

    @field_validator("storage_dir")
    @classmethod
    def _absolute(cls, value: Path) -> Path:
        return value.resolve()


@lru_cache
def get_settings() -> Settings:
    return Settings()  # values come from the environment and .env
