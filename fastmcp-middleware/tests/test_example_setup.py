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
        self._record("create", item)
        if self.exists:
            # The SDK builds it from an HTTP response; the setup only looks at its type.
            raise PermitAlreadyExistsError.__new__(PermitAlreadyExistsError)

    create = assign_role = _create

    async def update(self, key, change):
        self._record("update", change, key=key)

    async def sync(self, user):
        self.calls.append(("sync", user))

    def _record(self, verb, item, **key):
        payload = item.model_dump(mode="json", exclude_none=True, exclude_unset=True)
        self.calls.append((f"{self.name}.{verb}", key | payload))


def permit_that_records(calls, exists):
    names = ("resources", "roles", "condition_sets", "condition_set_rules", "users")
    api = SimpleNamespace(**{name: Endpoint(name, calls, exists) for name in names})
    return cast(Permit, SimpleNamespace(api=api))


@pytest.mark.parametrize("exists", [False, True])
async def test_setup_updates_only_what_exists(exists):
    calls = []

    await setup_permit.write_policy(permit_that_records(calls, exists))

    updates = {f"{call} {payload['key']}" for call, payload in calls if ".update" in call}
    assert [user for call, user in calls if call == "sync"] == [{"key": "alice"}, {"key": "bob"}]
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


@pytest.mark.parametrize(("exists", "verb"), [(False, "create"), (True, "update")])
async def test_setup_writes_the_policy_the_readme_describes(exists, verb):
    calls = []

    await setup_permit.write_policy(permit_that_records(calls, exists))

    def sent(call):
        return [payload for name, payload in calls if name == call]

    server, server_tools = sent(f"resources.{verb}")
    assert set(server["actions"]) == {"greet", "greet-jwt", "conditional-greet"}
    assert server["attributes"] == {"arg_number": {"type": "number"}}
    assert set(server_tools["actions"]) == {"list"}
    assert {role["key"]: set(role["permissions"]) for role in sent(f"roles.{verb}")} == {
        "admin": {
            "mcp_server_tools:list",
            "mcp_server:greet",
            "mcp_server:greet-jwt",
            "mcp_server:conditional-greet",
        },
        "member": {"mcp_server_tools:list", "mcp_server:greet"},
    }
    (big_greets,) = sent(f"condition_sets.{verb}")
    assert big_greets["conditions"] == {
        "allOf": [{"allOf": [{"resource.arg_number": {"greater-than": 10}}]}]
    }
    assert sent("condition_set_rules.create") == [
        {
            "user_set": "__autogen_member",
            "permission": "mcp_server:conditional-greet",
            "resource_set": "big_greets",
        }
    ]
    assert sent("users.create") == [
        {"user": "alice", "role": "admin", "tenant": "default"},
        {"user": "bob", "role": "member", "tenant": "default"},
    ]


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
