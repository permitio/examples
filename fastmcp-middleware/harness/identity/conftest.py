"""Fixtures of the identity harness."""

import os
from collections.abc import AsyncGenerator
from pathlib import Path

import pytest

from harness.identity.support import Policy, new_policy


@pytest.fixture(autouse=True)
def _only_the_test_sets_the_middleware(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    """Keep PERMIT_MCP_* variables and a .env file on this machine out of the settings."""
    for name in list(os.environ):
        if name.startswith("PERMIT_MCP_"):
            monkeypatch.delenv(name)
    monkeypatch.chdir(tmp_path)


@pytest.fixture
async def policy() -> AsyncGenerator[Policy]:
    """This test's own policy data in Permit, removed when the test ends."""
    async with new_policy() as created:
        yield created
