import os

import pytest


@pytest.fixture(autouse=True)
def _clean_environment(monkeypatch, tmp_path):
    for name in os.environ:
        if name.startswith("PERMIT_MCP_"):
            monkeypatch.delenv(name)
    monkeypatch.chdir(tmp_path)
