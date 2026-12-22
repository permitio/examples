import asyncio
import socket
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from typing import Any

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from permit import Permit

import main
from main import PermissionChecker, create_app
from settings import get_settings

ADMIN = {"Authorization": "Bearer admin@permit-todo.app"}
USER = {"Authorization": "Bearer user@permit-todo.app"}


@dataclass
class FakePermit:
    """Answers `check` with `allow` and records every check it gets."""

    allow: bool = True
    checks: list[tuple[str, str, dict[str, Any]]] = field(default_factory=list)

    async def check(self, user: str, action: str, resource: dict[str, Any]) -> bool:
        self.checks.append((user, action, resource))
        return self.allow


async def running(app: FastAPI) -> AsyncIterator[AsyncClient]:
    """A client for `app`, with its lifespan (the Permit client and the tasks) started."""
    async with (
        app.router.lifespan_context(app),
        AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client,
    ):
        yield client


async def client_for(permit: PermissionChecker) -> AsyncIterator[AsyncClient]:
    async for client in running(create_app(permit)):
        yield client


@pytest.fixture
def permit() -> FakePermit:
    return FakePermit()


@pytest.fixture
async def client(permit: FakePermit) -> AsyncIterator[AsyncClient]:
    async for test_client in client_for(permit):
        yield test_client


async def test_lists_the_seeded_tasks_without_a_token(
    client: AsyncClient, permit: FakePermit
) -> None:
    response = await client.get("/tasks")

    assert response.status_code == 200
    assert [(t["id"], t["title"], t["checked"]) for t in response.json()] == [
        (1, "Task 1", False),
        (2, "Task 2", True),
        (3, "Task 3", False),
    ]
    assert permit.checks == []


async def test_gets_one_task_and_404s_for_unknown_ids(client: AsyncClient) -> None:
    response = await client.get("/tasks/2")
    assert response.json()["owner"] == "user@permit-todo.app"
    for task_id in (0, -1, 4):
        response = await client.get(f"/tasks/{task_id}")
        assert response.status_code == 404
        assert response.json() == {"detail": f"Task {task_id} not found"}


async def test_create_asks_permit_with_the_body_as_attributes(
    client: AsyncClient, permit: FakePermit
) -> None:
    body = {"title": "New Task", "checked": "true"}
    response = await client.post("/tasks", json=body, headers=ADMIN)

    assert response.status_code == 200
    assert response.json() == {
        "id": 4,
        "title": "New Task",
        "checked": True,
        "owner": "admin@permit-todo.app",
    }
    assert permit.checks == [
        ("admin@permit-todo.app", "post", {"type": "tasks", "attributes": body}),
    ]


async def test_create_is_403_when_permit_denies_and_stores_nothing(
    client: AsyncClient, permit: FakePermit
) -> None:
    permit.allow = False

    response = await client.post("/tasks", json={"title": "New Task"}, headers=USER)

    assert response.status_code == 403
    assert response.json() == {"detail": "Not authorized"}
    assert len((await client.get("/tasks")).json()) == 3


async def test_create_without_a_token_is_rejected_before_permit(
    client: AsyncClient, permit: FakePermit
) -> None:
    response = await client.post("/tasks", json={"title": "New Task"})

    assert response.status_code == 401
    assert permit.checks == []


@pytest.mark.parametrize("body", ["", "[1, 2]"])
async def test_create_with_a_body_that_is_not_an_object_checks_no_attributes(
    client: AsyncClient, permit: FakePermit, body: str
) -> None:
    headers = {**ADMIN, "Content-Type": "application/json"}
    response = await client.post("/tasks", content=body, headers=headers)

    assert response.status_code == 422
    assert permit.checks == [("admin@permit-todo.app", "post", {"type": "tasks", "attributes": {}})]


async def test_update_needs_only_a_token_and_keeps_the_owner(
    client: AsyncClient, permit: FakePermit
) -> None:
    body = {"title": "Mine now", "checked": False, "owner": "user@permit-todo.app"}
    response = await client.put("/tasks/1", json=body, headers=USER)

    assert response.status_code == 200
    assert response.json() == {
        "id": 1,
        "title": "Mine now",
        "checked": False,
        "owner": "admin@permit-todo.app",
    }
    assert permit.checks == []
    assert (await client.put("/tasks/1", json=body)).status_code == 401
    assert (await client.put("/tasks/9", json=body, headers=USER)).status_code == 404


async def test_delete_asks_permit_with_the_stored_task_as_attributes(
    client: AsyncClient, permit: FakePermit
) -> None:
    response = await client.delete("/tasks/2", headers=USER)

    assert response.status_code == 200
    assert response.json()["title"] == "Task 2"
    stored = {"title": "Task 2", "checked": True, "owner": "user@permit-todo.app"}
    assert permit.checks == [
        ("user@permit-todo.app", "delete", {"type": "tasks", "attributes": stored}),
    ]
    assert [t["id"] for t in (await client.get("/tasks")).json()] == [1, 3]


async def test_ids_stay_stable_after_a_delete(client: AsyncClient) -> None:
    await client.delete("/tasks/1", headers=ADMIN)
    created = await client.post("/tasks", json={"title": "Later"}, headers=ADMIN)

    assert created.json()["id"] == 4
    assert (await client.get("/tasks/3")).json()["title"] == "Task 3"
    assert (await client.get("/tasks/1")).status_code == 404


async def test_delete_is_403_when_permit_denies_and_keeps_the_task(
    client: AsyncClient, permit: FakePermit
) -> None:
    permit.allow = False

    response = await client.delete("/tasks/1", headers=USER)

    assert response.status_code == 403
    assert (await client.get("/tasks/1")).status_code == 200


async def test_delete_of_an_unknown_task_is_404_without_asking_permit(
    client: AsyncClient, permit: FakePermit
) -> None:
    assert (await client.delete("/tasks/7", headers=ADMIN)).status_code == 404
    assert permit.checks == []


async def test_an_unreachable_pdp_is_503_not_a_crash() -> None:
    unreachable = Permit(pdp="http://127.0.0.1:9", token="permit_key_test")
    async for client in client_for(unreachable):
        response = await client.post("/tasks", json={"title": "New Task"}, headers=ADMIN)

        assert response.status_code == 503
        assert "PDP" in response.json()["detail"]


async def test_a_pdp_that_never_answers_is_503_within_the_timeout(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(main, "PDP_TIMEOUT_SECONDS", 1)
    # It accepts connections and nothing reads them.
    with socket.create_server(("127.0.0.1", 0)) as hung_pdp:
        monkeypatch.setenv("PERMIT_API_KEY", "permit_key_test")
        monkeypatch.setenv("PERMIT_PDP_URL", f"http://127.0.0.1:{hung_pdp.getsockname()[1]}")
        get_settings.cache_clear()
        try:
            async for client in running(create_app()):
                async with asyncio.timeout(10):
                    response = await client.delete("/tasks/1", headers=ADMIN)

                assert response.status_code == 503
                assert "PDP" in response.json()["detail"]
                assert (await client.get("/tasks/1")).status_code == 200
        finally:
            get_settings.cache_clear()


async def test_root_redirects_to_the_swagger_ui(client: AsyncClient) -> None:
    response = await client.get("/", follow_redirects=False)

    assert response.status_code == 307
    assert response.headers["location"] == "/docs"


async def test_the_app_without_a_permit_client_connects_to_the_pdp_in_the_settings(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("PERMIT_API_KEY", "permit_key_test")
    monkeypatch.setenv("PERMIT_PDP_URL", "http://127.0.0.1:9")
    get_settings.cache_clear()
    try:
        async for client in running(create_app()):
            response = await client.post("/tasks", json={"title": "New Task"}, headers=ADMIN)

            assert response.status_code == 503
    finally:
        get_settings.cache_clear()
