"""Settings, read from the environment and from `.env`."""

from pydantic import SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

# Hasura refuses an HS256 key shorter than this, so the app does too.
MIN_JWT_SECRET_LENGTH = 32


class Settings(BaseSettings):
    """The app's and the setup's settings. Names match the variables in `.env.example`."""

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    permit_api_key: SecretStr
    permit_api_url: str = "https://api.permit.io"
    permit_pdp_url: str = "http://localhost:7766"
    hasura_graphql_url: str = "http://localhost:8080/v1/graphql"
    hasura_admin_secret: SecretStr
    # Signs the sign-in tokens. Hasura verifies them with the same key.
    jwt_secret: SecretStr

    @field_validator("jwt_secret")
    @classmethod
    def _jwt_secret_long_enough(cls, value: SecretStr) -> SecretStr:
        if len(value.get_secret_value()) < MIN_JWT_SECRET_LENGTH:
            msg = (
                f"JWT_SECRET must be at least {MIN_JWT_SECRET_LENGTH} characters "
                "(try `openssl rand -hex 32`)"
            )
            raise ValueError(msg)
        return value
