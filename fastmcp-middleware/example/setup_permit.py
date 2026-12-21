"""Write the example's policy and users to a Permit environment: python -m example.setup_permit.

Creates what is missing and updates what is there, so it is safe to run again. Then it waits until
the PDP answers as the policy says.
"""

import asyncio
import os
from collections.abc import Awaitable, Callable

from permit import (
    ActionBlockEditable,
    AttributeBlockEditable,
    AttributeType,
    ConditionSetCreate,
    ConditionSetRuleCreate,
    ConditionSetType,
    ConditionSetUpdate,
    Permit,
    PermitAlreadyExistsError,
    PermitConnectionError,
    ResourceCreate,
    ResourceUpdate,
    RoleAssignmentCreate,
    RoleCreate,
    RoleUpdate,
)

TENANT = "default"

# What the middleware asks about: a tool call is an action on mcp_server, named after the tool, and
# an argument is an attribute with the prefix arg_.
RESOURCES = (
    ResourceCreate(
        key="mcp_server",
        name="MCP server",
        actions={
            tool: ActionBlockEditable(name=tool)
            for tool in ("greet", "greet-jwt", "conditional-greet")
        },
        attributes={"arg_number": AttributeBlockEditable(type=AttributeType.number)},
    ),
    ResourceCreate(
        key="mcp_server_tools",
        name="MCP server tools",
        actions={"list": ActionBlockEditable(name="list")},
    ),
)

ROLES = (
    RoleCreate(
        key="admin",
        name="Admin",
        permissions=[
            "mcp_server_tools:list",
            "mcp_server:greet",
            "mcp_server:greet-jwt",
            "mcp_server:conditional-greet",
        ],
    ),
    RoleCreate(
        key="member",
        name="Member",
        permissions=["mcp_server_tools:list", "mcp_server:greet"],
    ),
)

BIG_GREETS = ConditionSetCreate(
    key="big_greets",
    name="Big greets",
    type=ConditionSetType.resourceset,
    resource_id="mcp_server",
    conditions={"allOf": [{"allOf": [{"resource.arg_number": {"greater-than": 10}}]}]},
)
# Permit keeps a user set for every role, named __autogen_<role>.
MEMBERS_MAKE_BIG_GREETS = ConditionSetRuleCreate(
    user_set="__autogen_member",
    permission="mcp_server:conditional-greet",
    resource_set=BIG_GREETS.key,
)

USERS = {"alice": "admin", "bob": "member"}

# (user, tool, arguments as attributes, expected decision)
PROBES = (
    ("alice", "greet-jwt", {}, True),
    ("bob", "greet", {}, True),
    ("bob", "greet-jwt", {}, False),
    ("bob", "conditional-greet", {"arg_number": 11}, True),
    ("bob", "conditional-greet", {"arg_number": 5}, False),
)


async def _ensure(
    label: str,
    create: Awaitable[object],
    update: Callable[[], Awaitable[object]] | None = None,
) -> None:
    try:
        await create
        print(f"created {label}")
    except PermitAlreadyExistsError:
        if update is not None:
            await update()
        print(f"{'kept' if update is None else 'updated'} {label}")


async def write_policy(permit: Permit) -> None:
    """Write the resources, the roles, the rule on an argument and the users."""
    api = permit.api
    for resource in RESOURCES:
        change = ResourceUpdate(
            name=resource.name, actions=resource.actions, attributes=resource.attributes
        )
        await _ensure(
            f"resource {resource.key}",
            api.resources.create(resource),
            lambda key=resource.key, change=change: api.resources.update(key, change),
        )
    for role in ROLES:
        change = RoleUpdate(name=role.name, permissions=role.permissions)
        await _ensure(
            f"role {role.key}",
            api.roles.create(role),
            lambda key=role.key, change=change: api.roles.update(key, change),
        )
    change = ConditionSetUpdate(name=BIG_GREETS.name, conditions=BIG_GREETS.conditions)
    await _ensure(
        f"resource set {BIG_GREETS.key}",
        api.condition_sets.create(BIG_GREETS),
        lambda: api.condition_sets.update(BIG_GREETS.key, change),
    )
    await _ensure(
        "rule: members make big greets", api.condition_set_rules.create(MEMBERS_MAKE_BIG_GREETS)
    )
    for user, role in USERS.items():
        await api.users.sync({"key": user})
        assignment = RoleAssignmentCreate(user=user, role=role, tenant=TENANT)
        await _ensure(f"{user} as {role}", api.users.assign_role(assignment))


async def wait_for_pdp(permit: Permit, attempts: int = 60, pause_seconds: float = 2) -> None:
    """Wait until the PDP answers every probe as the policy says.

    Raises:
        TimeoutError: If it still doesn't after the last attempt.
    """
    for _ in range(attempts):
        if await _pdp_matches(permit):
            return
        await asyncio.sleep(pause_seconds)
    msg = (
        "The PDP doesn't answer as the policy says. Check that it runs, with the same API key, "
        "and that alice and bob have no other roles in Permit."
    )
    raise TimeoutError(msg)


async def _pdp_matches(permit: Permit) -> bool:
    try:
        for user, action, attributes, expected in PROBES:
            resource = {"type": "mcp_server", "attributes": attributes}
            if await permit.check(user, action, resource) is not expected:
                return False
    except PermitConnectionError as error:
        print(f"waiting for the PDP: {error}")
        return False
    return True


async def main() -> None:
    """Write the policy, then wait for the PDP."""
    async with Permit(
        token=os.environ["PERMIT_MCP_PERMIT_API_KEY"],
        api_url=os.environ.get("PERMIT_API_URL", "https://api.permit.io"),
        pdp=os.environ.get("PERMIT_MCP_PERMIT_PDP_URL", "http://localhost:7766"),
    ) as permit:
        await write_policy(permit)
        await wait_for_pdp(permit)
    print("the PDP answers as the policy says")


if __name__ == "__main__":
    asyncio.run(main())
