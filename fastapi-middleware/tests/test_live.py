"""The blog post's walkthrough, over HTTP against a running stack.

Skipped unless `LIVE_APP_URL` points at one: CI's, with the mock PDP
(`tests/visual/compose.ci.yml`), or `docker compose up` against a real Permit environment. Each run
works on tasks it creates and changes none of the seeded tasks, so it can run again on the same
stack.
"""

import os
from collections.abc import Iterator

import httpx
import pytest

LIVE_APP_URL = os.environ.get("LIVE_APP_URL", "")
ADMIN = {"Authorization": "Bearer admin@permit-todo.app"}
USER = {"Authorization": "Bearer user@permit-todo.app"}
DENIED = {"detail": "Not authorized"}

pytestmark = pytest.mark.skipif(not LIVE_APP_URL, reason="set LIVE_APP_URL to run against a stack")


@pytest.fixture(scope="module")
def api() -> Iterator[httpx.Client]:
    with httpx.Client(base_url=LIVE_APP_URL, timeout=30) as client:
        yield client


def test_everyone_lists_the_tasks(api: httpx.Client) -> None:
    response = api.get("/tasks")

    assert response.status_code == 200
    assert {"Task 1", "Task 2", "Task 3"} <= {task["title"] for task in response.json()}


def test_creating_a_task_needs_a_token_and_the_admin_role(api: httpx.Client) -> None:
    body = {"title": "New Task", "checked": "true"}

    assert api.post("/tasks", json=body).status_code == 401
    denied = api.post("/tasks", json=body, headers=USER)
    assert (denied.status_code, denied.json()) == (403, DENIED)

    created = api.post("/tasks", json=body, headers=ADMIN)
    assert created.status_code == 200, created.text
    assert created.json()["owner"] == "admin@permit-todo.app"
    assert created.json()["checked"] is True


def test_deleting_needs_an_owned_and_checked_task(api: httpx.Client) -> None:
    created = api.post("/tasks", json={"title": "Delete me", "checked": True}, headers=ADMIN)
    assert created.status_code == 200, created.text
    task = f"/tasks/{created.json()['id']}"

    updated = api.put(task, json={"title": "Delete me", "checked": False}, headers=USER)
    assert updated.status_code == 200, updated.text
    assert updated.json()["owner"] == "admin@permit-todo.app"

    not_done = api.delete(task, headers=ADMIN)
    assert (not_done.status_code, not_done.json()) == (403, DENIED)

    assert api.put(task, json={"title": "Delete me", "checked": True}, headers=ADMIN).is_success
    not_owner = api.delete(task, headers=USER)
    assert (not_owner.status_code, not_owner.json()) == (403, DENIED)

    deleted = api.delete(task, headers=ADMIN)
    assert deleted.status_code == 200, deleted.text
    assert api.get(task).status_code == 404


def test_nobody_deletes_another_users_done_task(api: httpx.Client) -> None:
    owned_by_user = next(
        task for task in api.get("/tasks").json() if task["title"] == "Task 2" and task["checked"]
    )

    response = api.delete(f"/tasks/{owned_by_user['id']}", headers=ADMIN)

    assert (response.status_code, response.json()) == (403, DENIED)
