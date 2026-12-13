"""What the setup reads from the environment."""

import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    """The Permit environment to write to and the PDP that serves it."""

    permit_api_key: str
    permit_api_url: str
    pdp_url: str


def get_settings() -> Settings:
    """Read the settings from the environment.

    Raises:
        ValueError: When `PERMIT_API_KEY` is missing or empty.
    """
    api_key = os.environ.get('PERMIT_API_KEY', '').strip()
    if not api_key:
        msg = 'Set PERMIT_API_KEY to an environment API key from Permit (see .env.example).'
        raise ValueError(msg)
    return Settings(
        permit_api_key=api_key,
        permit_api_url=os.environ.get('PERMIT_API_URL', 'https://api.permit.io'),
        pdp_url=os.environ.get('PERMIT_PDP_URL', 'http://localhost:7766'),
    )
