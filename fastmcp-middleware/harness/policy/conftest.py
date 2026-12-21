import os
import subprocess
from pathlib import Path

import pytest
from permit import Permit

from harness.policy.support import Policy

COMPOSE = ("docker", "compose", "--file", str(Path(__file__).with_name("compose.yml")))


@pytest.fixture(scope="session")
def pdp_url():
    """A PDP of the harness's own, removed at the end."""
    missing = [name for name in ("PERMIT_API_KEY", "PDP_PORT") if not os.environ.get(name)]
    if missing:
        pytest.fail(f"set {' and '.join(missing)}: see harness/policy/STATUS.md")
    try:
        subprocess.run([*COMPOSE, "up", "--detach"], check=True)
        yield f"http://localhost:{os.environ['PDP_PORT']}"
    finally:
        subprocess.run([*COMPOSE, "down", "--volumes"], check=True)


@pytest.fixture
async def permit(pdp_url):
    # The backend's address is fixed, so that the harness can't write to Permit cloud.
    client = Permit(
        token=os.environ["PERMIT_API_KEY"], pdp=pdp_url, api_url="http://localhost:8000"
    )
    yield client
    await client.close()


@pytest.fixture
async def policy(permit):
    data = Policy(permit)
    try:
        await data.create_resources()
        yield data
    finally:
        await data.remove()
