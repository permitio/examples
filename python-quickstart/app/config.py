"""Settings, read from the environment and from `.env`."""

import secrets
from functools import lru_cache

from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


def _random_secret() -> SecretStr:
    return SecretStr(secrets.token_urlsafe(32))


class Settings(BaseSettings):
    """The app's and the setup's settings. Names match the variables in `.env.example`."""

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    permit_api_key: SecretStr
    permit_api_url: str = "https://api.permit.io"
    permit_pdp_url: str = "http://localhost:7766"
    database_url: str = "postgresql+asyncpg://postgres:postgres@localhost:5432/designs"
    # Signs the sign-in tokens. Without one, each start picks a new secret, so tokens issued before
    # a restart stop working.
    token_secret: SecretStr = Field(default_factory=_random_secret)

    @field_validator("token_secret", mode="before")
    @classmethod
    def _token_secret_long_enough(cls, value: object) -> object:
        raw = value.get_secret_value() if isinstance(value, SecretStr) else value
        if raw in (None, ""):
            return _random_secret()
        if isinstance(raw, str) and len(raw) < 32:
            msg = "TOKEN_SECRET must be at least 32 characters (try `openssl rand -hex 32`)"
            raise ValueError(msg)
        return value


@lru_cache
def get_settings() -> Settings:
    """Returns the settings, read once per process."""
    return Settings()
