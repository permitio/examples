"""The fixtures: one PDP container for the run, and an SDK client for each test."""

import os
import secrets
from collections.abc import AsyncIterator, Iterator

import pytest
from fastmcp.utilities.http import find_available_port
from permit import Permit

from harness.failure.support import API_URL, Pdp


@pytest.fixture(scope="session")
def pdp() -> Iterator[Pdp]:
    """A PDP connected to the local environment that PERMIT_API_KEY belongs to."""
    api_key = os.environ.get("PERMIT_API_KEY")
    if not api_key:
        pytest.fail("set PERMIT_API_KEY to the key of a local Permit environment", pytrace=False)
    name = f"fastmcp-mw-failure-pdp-{secrets.token_hex(3)}"
    container = Pdp(name, find_available_port(), api_key)
    with container.running():
        yield container


@pytest.fixture
async def permit(pdp: Pdp) -> AsyncIterator[Permit]:
    """A client that writes to the environment and asks the PDP."""
    async with Permit(token=pdp.api_key, api_url=API_URL, pdp=pdp.url, pdp_timeout=5) as client:
        yield client


@pytest.fixture(params=["auto", "legacy"])
def mode(request: pytest.FixtureRequest) -> str:
    """The current MCP protocol, and the one with an initialize handshake."""
    return request.param
