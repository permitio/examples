"""Settings, read from the environment and from `.env`."""

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

ModelProvider = Literal["gemini", "ollama", "scripted"]
MIN_SECRET_BYTES = 32


class Settings(BaseSettings):
    """Everything the app, the MCP server and the setup read from the environment."""

    model_config = SettingsConfigDict(env_file=".env", env_ignore_empty=True, extra="ignore")

    permit_api_key: SecretStr
    permit_api_url: str = "https://api.permit.io"
    permit_pdp_url: str = "http://localhost:7766"
    tenant: str = "default"

    db_path: Path = Path("food_ordering.db")
    # Signs the sign-in tokens. Empty: a random secret per start, so tokens end with the process.
    jwt_secret: SecretStr = SecretStr("")
    token_minutes: int = Field(default=30, gt=0)

    # Which model plans the tool calls. Unset: Gemini when GEMINI_API_KEY is set, else scripted.
    model_provider: ModelProvider | None = None
    gemini_api_key: SecretStr = SecretStr("")
    gemini_model: str = "gemini-3.6-flash"
    ollama_url: str = "http://localhost:11434"
    ollama_model: str = "qwen3:8b"

    @field_validator("jwt_secret")
    @classmethod
    def long_enough(cls, secret: SecretStr) -> SecretStr:
        """HS256 needs a key of at least 32 bytes."""
        if 0 < len(secret.get_secret_value().encode()) < MIN_SECRET_BYTES:
            raise ValueError(
                f"JWT_SECRET must be at least {MIN_SECRET_BYTES} bytes, or empty for a random one"
            )
        return secret

    @property
    def provider(self) -> ModelProvider:
        """The model provider in use."""
        if self.model_provider is not None:
            return self.model_provider
        return "gemini" if self.gemini_api_key.get_secret_value() else "scripted"


@lru_cache
def get_settings() -> Settings:
    """The settings, read once."""
    return Settings()
