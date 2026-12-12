import json

import httpx
import pytest

from app.catalog import RESTAURANTS
from app.permit_api import Scope
from scripts.setup_permit import PermitRest, role_assignments, wait_for_pdp, write_policy


class FakePermitApi:
    """Answers 409 for objects that exist, as Permit does, and records each call."""

    def __init__(self, existing: set[str] | None = None, fail: str | None = None) -> None:
        self.existing = existing or set()
        self.fail = fail
        self.calls: list[tuple[str, str, object]] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content) if request.content else None
        self.calls.append((request.method, request.url.path, body))
        if request.url.path == self.fail:
            return httpx.Response(500, text="boom")
        if request.method == "POST" and request.url.path in self.existing:
            return httpx.Response(409, json={"title": "exists"})
        return httpx.Response(200, json={})


def rest(api: FakePermitApi) -> PermitRest:
    return PermitRest(
        httpx.AsyncClient(base_url="http://permit.test", transport=httpx.MockTransport(api))
    )


async def test_a_fresh_environment_gets_everything_created() -> None:
    api = FakePermitApi()
    await write_policy(rest(api), Scope("p", "e"), "default")
    methods = {method for method, _, _ in api.calls}
    assert methods == {"POST", "PUT"}
    paths = [path for _, path, _ in api.calls]
    assert paths[0] == "/v2/schema/p/e/resources"
    assert paths.count("/v2/elements/p/e/config") == 3
    assert paths.count("/v2/facts/p/e/resource_instances") == len(RESTAURANTS)
    assert paths[-1] == "/v2/facts/p/e/role_assignments/bulk"


async def test_existing_objects_are_updated() -> None:
    api = FakePermitApi(
        {
            "/v2/schema/p/e/resources",
            "/v2/schema/p/e/resources/restaurants/roles",
            "/v2/elements/p/e/config",
        }
    )
    await write_policy(rest(api), Scope("p", "e"), "default")
    patches = [(path, body) for method, path, body in api.calls if method == "PATCH"]
    assert (
        "/v2/schema/p/e/resources/restaurants/roles/parent",
        {
            "name": "Parent",
            "permissions": ["create", "read", "update", "delete"],
        },
    ) in patches
    assert [p for p, _ in patches if p.startswith("/v2/elements")] == [
        "/v2/elements/p/e/config/restaurant-requests",
        "/v2/elements/p/e/config/dish-approval",
        "/v2/elements/p/e/config/dish-requests",
    ]


async def test_an_error_stops_the_setup_with_permits_answer() -> None:
    api = FakePermitApi(fail="/v2/schema/p/e/resources")
    with pytest.raises(RuntimeError, match="POST /v2/schema/p/e/resources answered 500: boom"):
        await write_policy(rest(api), Scope("p", "e"), "default")


def test_role_assignments() -> None:
    assignments = {(a["user"], a["role"], a["resource_instance"]) for a in role_assignments("t")}
    assert ("joe", "_Reviewer_", "restaurants:fancy-french") in assignments
    assert ("jane", "parent", "restaurants:sushi-world") in assignments
    assert ("henry", "child-can-view", "restaurants:pizza-palace") in assignments
    assert not any(user == "rose" and "fancy-french" in where for user, _, where in assignments)
    assert len(assignments) == 2 * 2 * 4 + 2 * 2


async def test_wait_for_pdp_retries_until_the_policy_arrives(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    answers = iter([False] * 3)

    def pdp(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/allowed"
        return httpx.Response(200, json={"allow": next(answers, True)})

    async def no_sleep(_: float) -> None:
        return None

    monkeypatch.setattr("scripts.setup_permit.asyncio.sleep", no_sleep)
    async with httpx.AsyncClient(
        base_url="http://pdp.test", transport=httpx.MockTransport(pdp)
    ) as client:
        await wait_for_pdp(client, "default")


async def test_wait_for_pdp_gives_up(monkeypatch: pytest.MonkeyPatch) -> None:
    async def no_sleep(_: float) -> None:
        return None

    monkeypatch.setattr("scripts.setup_permit.asyncio.sleep", no_sleep)
    monkeypatch.setattr("scripts.setup_permit.PDP_WAIT_SECONDS", -1)
    async with httpx.AsyncClient(
        base_url="http://pdp.test",
        transport=httpx.MockTransport(lambda _: httpx.Response(200, json={"allow": False})),
    ) as client:
        with pytest.raises(RuntimeError, match="The PDP still denies"):
            await wait_for_pdp(client, "default")
