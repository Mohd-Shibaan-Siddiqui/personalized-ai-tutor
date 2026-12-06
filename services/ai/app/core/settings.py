"""Configuration from environment variables (and services/ai/.env).

Invalid configuration stops the service at startup with a clear message, instead of
failing later in the middle of a request (phase-1-plan P1-12).
"""

from functools import lru_cache
from typing import Literal

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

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


@lru_cache
def get_settings() -> Settings:
    return Settings()  # values come from the environment and .env
