"""The service's settings, read from the environment once at start."""

import os
from collections.abc import Mapping
from dataclasses import dataclass, field

from pydantic import SecretStr


@dataclass(frozen=True)
class PermitSettings:
    """Where Permit and the PDP are, and the environment's API key."""

    api_key: SecretStr = field(repr=False)
    api_url: str
    pdp_url: str


@dataclass(frozen=True)
class LlmSettings:
    """An OpenAI-compatible endpoint, its key and the two models the chat uses."""

    base_url: str
    api_key: SecretStr = field(repr=False)
    chat_model: str
    embedding_model: str


def _required(env: Mapping[str, str], name: str) -> str:
    value = env.get(name, "").strip()
    if not value:
        raise RuntimeError(f"{name} is not set. Copy .env.example to .env and fill it in.")
    return value


def load_permit_settings(env: Mapping[str, str] = os.environ) -> PermitSettings:
    """Reads PERMIT_API_KEY, PERMIT_API_URL and PERMIT_PDP_URL. Raises naming a missing one."""
    return PermitSettings(
        api_key=SecretStr(_required(env, "PERMIT_API_KEY")),
        api_url=env.get("PERMIT_API_URL", "").strip() or "https://api.permit.io",
        pdp_url=_required(env, "PERMIT_PDP_URL"),
    )


def load_llm_settings(env: Mapping[str, str] = os.environ) -> LlmSettings:
    """Reads the four LLM_ and EMBEDDING_ values. Raises naming the first missing one."""
    return LlmSettings(
        base_url=_required(env, "LLM_BASE_URL"),
        api_key=SecretStr(_required(env, "LLM_API_KEY")),
        chat_model=_required(env, "LLM_MODEL"),
        embedding_model=_required(env, "EMBEDDING_MODEL"),
    )
