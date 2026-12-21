from types import SimpleNamespace
from typing import cast

import pytest
from permit import Permit, PermitAlreadyExistsError, PermitConnectionError

from example import setup_permit


class Endpoint:
    """One namespace of permit.api: records calls, and answers a create with a 409 if told to."""

    def __init__(self, name, calls, exists):
        self.name, self.calls, self.exists = name, calls, exists

    async def _create(self, item):
        self.calls.append(f"{self.name}.create")
        if self.exists:
            # The SDK builds it from an HTTP response; the setup only looks at its type.
            raise PermitAlreadyExistsError.__new__(PermitAlreadyExistsError)

    create = assign_role = _create

    async def update(self, key, change):
        self.calls.append(f"{self.name}.update {key}")

    async def sync(self, user):
        self.calls.append(f"sync {user['key']}")


def permit_that_records(calls, exists):
    names = ("resources", "roles", "condition_sets", "condition_set_rules", "users")
    api = SimpleNamespace(**{name: Endpoint(name, calls, exists) for name in names})
    return cast(Permit, SimpleNamespace(api=api))


@pytest.mark.parametrize("exists", [False, True])
async def test_setup_updates_only_what_exists(exists):
    calls = []

    await setup_permit.write_policy(permit_that_records(calls, exists))

    updates = {call for call in calls if ".update" in call}
    assert {"sync alice", "sync bob"} <= set(calls)
    assert updates == (
        {
            "resources.update mcp_server",
            "resources.update mcp_server_tools",
            "roles.update admin",
            "roles.update member",
            "condition_sets.update big_greets",
        }
        if exists
        else set()
    )


class Pdp:
    """Fails to answer, then answers wrongly, then answers as the policy says."""

    def __init__(self, answers):
        self.answers = answers

    async def check(self, user, action, resource):
        if self.answers:
            answer = self.answers.pop(0)
            if isinstance(answer, Exception):
                raise answer
            return answer
        return next(
            expected
            for *probe, expected in setup_permit.PROBES
            if probe == [user, action, resource["attributes"]]
        )


async def test_setup_waits_for_the_pdp():
    pdp = Pdp([PermitConnectionError("starting"), False])

    await setup_permit.wait_for_pdp(cast(Permit, pdp), attempts=3, pause_seconds=0)

    assert pdp.answers == []


async def test_setup_gives_up_on_a_pdp_with_another_policy():
    with pytest.raises(TimeoutError, match="same API key"):
        await setup_permit.wait_for_pdp(cast(Permit, Pdp([False] * 2)), 2, pause_seconds=0)
