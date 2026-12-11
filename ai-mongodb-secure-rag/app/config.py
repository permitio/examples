"""Settings, read from the environment and from `.env`."""

from functools import lru_cache
from pathlib import Path

from pydantic import SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

EXAMPLE_DIR = Path(__file__).resolve().parent.parent
# The MongoDB container Compose publishes on your machine.
LOCAL_MONGODB_URI = "mongodb://localhost:27017/?directConnection=true"


class Settings(BaseSettings):
    """The API's, the setup's and the watcher's settings. Names match `.env.example`."""

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    permit_api_key: SecretStr
    permit_api_url: str = "https://api.permit.io"
    permit_pdp_url: str = "http://localhost:7766"
    mongodb_uri: SecretStr = SecretStr(LOCAL_MONGODB_URI)
    # Without a key the example embeds with a local keyword model and answers with the passages it
    # found; with one it embeds with OpenAI and has an OpenAI model write the answer.
    openai_api_key: SecretStr | None = None
    openai_chat_model: str = "gpt-6-luna"
    docs_dir: Path = EXAMPLE_DIR / "docs"
    # Only for the browser test (e2e/), which runs against a stand-in PDP and no Permit API: setup
    # then writes nothing to Permit and fills only MongoDB.
    skip_permit_setup: bool = False

    @field_validator("openai_api_key", mode="before")
    @classmethod
    def _empty_key_is_none(cls, value: object) -> object:
        return None if value == "" else value

    @field_validator("mongodb_uri", mode="before")
    @classmethod
    def _empty_uri_is_local(cls, value: object) -> object:
        return LOCAL_MONGODB_URI if value == "" else value


@lru_cache
def get_settings() -> Settings:
    """Returns the settings, read once per process."""
    return Settings()
