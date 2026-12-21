"""End-to-end tests against the Compose stack: `docker compose up --build --wait`, then
`uv run pytest -m e2e`. They drive the client the way the tutorial does, and change the policy by
adding files to policy/, which OPAL delivers to the Cedar agent.
"""

import contextlib
import io
import os
import re
import shutil
import time
from collections.abc import Callable, Generator
from pathlib import Path

import pytest
import requests

import tinytodo

pytestmark = pytest.mark.e2e

EXAMPLE = Path(__file__).resolve().parents[2]
AGENT_URL = os.environ.get("CEDAR_AGENT_URL", "http://localhost:8180")
# A data change reaches the agent in about a second. A policy change waits for the policy-repo
# watch loop (3 s) and the OPAL server's poll (10 s); allow for a slow CI runner.
DATA_DEADLINE = 30
POLICY_DEADLINE = 90


def run(command: Callable[..., None], *args: object, **kwargs: object) -> str:
    """Runs a client command and returns what it printed."""
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        command(*args, **kwargs)
    return out.getvalue().strip()


def eventually(
    command: Callable[..., None], *args: object, expect: str, deadline: float = DATA_DEADLINE
) -> str:
    """Repeats a command until its output contains `expect`, since OPAL syncs asynchronously."""
    start = time.monotonic()
    while True:
        out = run(command, *args)
        if expect in out:
            return out
        if time.monotonic() - start > deadline:
            name = getattr(command, "__name__", command)
            pytest.fail(f"after {deadline}s, {name}{args} still prints: {out}")
        time.sleep(0.5)


def as_user(user: tinytodo.User) -> None:
    run(tinytodo.set_user, user)


def new_list(owner: tinytodo.User, name: str) -> str:
    as_user(owner)
    out = run(tinytodo.create_list, name)
    match = re.fullmatch(r"Created list ID (\d+)", out)
    assert match, out
    list_id = match.group(1)
    # The agent knows the new list once OPAL has delivered the entities.
    eventually(tinytodo.get_list, list_id, expect=f"=== {name} ===")
    return list_id


@contextlib.contextmanager
def extra_policies(*names: str) -> Generator[None]:
    """Copies files from policy-extras/ into policy/ for the duration, then removes them."""
    added = [EXAMPLE / "policy" / name for name in names]
    for name, target in zip(names, added, strict=True):
        shutil.copyfile(EXAMPLE / "policy-extras" / name, target)
    try:
        yield
    finally:
        for target in added:
            target.unlink(missing_ok=True)


def agent_decision(principal: str, action: str, resource: str) -> str:
    body = {"principal": principal, "action": action, "resource": resource, "context": {}}
    resp = requests.post(f"{AGENT_URL}/v1/is_authorized", json=body, timeout=5)
    resp.raise_for_status()
    return resp.json()["decision"]


def wait_for_policy(want: str) -> None:
    """Waits until the agent answers `want` to "may aaron, an intern, create a list?"."""
    start = time.monotonic()
    args = ('User::"aaron"', 'Action::"CreateList"', 'Application::"TinyTodo"')
    while (got := agent_decision(*args)) != want:
        if time.monotonic() - start > POLICY_DEADLINE:
            pytest.fail(f"after {POLICY_DEADLINE}s the agent still answers {got}, not {want}")
        time.sleep(1)


def agent_policy_ids() -> set[str]:
    resp = requests.get(f"{AGENT_URL}/v1/policies", timeout=5)
    resp.raise_for_status()
    return {policy["id"] for policy in resp.json()}


@pytest.fixture(autouse=True)
def stack_is_up() -> None:
    try:
        requests.get(f"{tinytodo.SERVER_URL}/api/entities/get", timeout=5).raise_for_status()
    except requests.RequestException as e:
        pytest.fail(f"no TinyTodo server at {tinytodo.SERVER_URL}; run docker compose up: {e}")


def test_the_tutorial_walkthrough():
    list_id = new_list(tinytodo.andrew, "Cedar blog post")
    assert (
        run(tinytodo.create_task, list_id, "Draft the post") == f"Created task on list ID {list_id}"
    )
    run(tinytodo.create_task, list_id, "Revise and polish")
    eventually(tinytodo.get_list, list_id, expect="2. [ ] Revise and polish")
    assert run(tinytodo.toggle_task, list_id, 1) == f"Toggled task on list ID {list_id}"
    eventually(tinytodo.get_list, list_id, expect="1. [X] Draft the post")

    # Policy 2: once the list is shared with interns, aaron may read it, but not change it.
    out = run(tinytodo.share_list, list_id, tinytodo.interns, read_only=True)
    assert out == f"Shared list ID {list_id} with interns as reader"
    as_user(tinytodo.aaron)
    eventually(tinytodo.get_list, list_id, expect="1. [X] Draft the post")
    assert run(tinytodo.toggle_task, list_id, 2) == (
        f"Access denied. User aaron is not authorized to Toggle Task on [{list_id}, 2]"
    )
    assert run(tinytodo.share_list, list_id, tinytodo.aaron, read_only=False).startswith(
        "Access denied."
    )

    # kesha is in temp, which contains interns; that doesn't make kesha an intern.
    as_user(tinytodo.kesha)
    assert run(tinytodo.get_list, list_id) == (
        f"Access denied. User kesha is not authorized to Get List on [{list_id}]"
    )
    assert list_id not in run(tinytodo.get_lists)

    # Policy 3: an editor may change the tasks.
    as_user(tinytodo.andrew)
    run(tinytodo.share_list, list_id, tinytodo.kesha, read_only=False)
    as_user(tinytodo.kesha)
    eventually(tinytodo.toggle_task, list_id, 2, expect="Toggled task")

    as_user(tinytodo.andrew)
    assert run(tinytodo.delete_list, list_id) == "List Deleted"
    assert run(tinytodo.get_list, list_id).startswith("Error (HTTP 404)")


def test_a_policy_change_reaches_the_agent_through_opal():
    list_id = new_list(tinytodo.andrew, "Andrew's private list")
    as_user(tinytodo.emina)
    assert run(tinytodo.get_list, list_id).startswith("Access denied.")
    as_user(tinytodo.aaron)
    created = run(tinytodo.create_list, "Aaron's list")
    assert created.startswith("Created list ID"), created

    extras = ("4-admins-do-anything.cedar", "5-interns-may-not-create-lists.cedar")
    with extra_policies(*extras):
        # Policy 5: interns may no longer create lists; kesha, not an intern, still may.
        wait_for_policy("Deny")
        assert set(extras) <= agent_policy_ids()
        assert run(tinytodo.create_list, "Another list") == (
            "Access denied. User aaron is not authorized to Create List on [Another list]"
        )
        as_user(tinytodo.kesha)
        assert run(tinytodo.create_list, "Kesha's list").startswith("Created list ID")
        # Policy 4: emina is an admin, so she may read any list.
        as_user(tinytodo.emina)
        eventually(tinytodo.get_list, list_id, expect="=== Andrew's private list ===")

    # Removing the files takes the policies out of the agent again.
    wait_for_policy("Allow")
    assert not set(extras) & agent_policy_ids()
    as_user(tinytodo.aaron)
    assert run(tinytodo.create_list, "Back again").startswith("Created list ID")
    as_user(tinytodo.emina)
    assert run(tinytodo.get_list, list_id).startswith("Access denied.")
