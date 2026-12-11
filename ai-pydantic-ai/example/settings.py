"""Settings from the environment, or from a `.env` file in the folder the command runs from."""

from functools import cache

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """What the agent and the setup read from the environment."""

    model_config = SettingsConfigDict(env_file='.env', extra='ignore')

    permit_api_key: str = Field(min_length=1)
    permit_api_url: str = 'https://api.permit.io'
    pdp_url: str = 'http://localhost:7766'
    agent_model: str = 'anthropic:claude-sonnet-5-5'
    anthropic_api_key: SecretStr = SecretStr('')


@cache
def get_settings() -> Settings:
    """Read the settings once.

    Raises:
        pydantic.ValidationError: When `PERMIT_API_KEY` is missing or empty.
    """
    return Settings()
