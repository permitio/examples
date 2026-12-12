"""Write the blog post's policy and users (`policy.py`) to a Permit environment.

Creates what is missing and updates what is there, so it is safe to run again. Then it waits until
the PDP answers as the policy says, so the app never starts against a half-synced PDP.

    uv run python setup_permit.py
"""

import asyncio
import sys
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

from permit import (
    ConditionSetUpdate,
    Permit,
    PermitAlreadyExistsError,
    PermitApiError,
    PermitConnectionError,
    ResourceUpdate,
    RoleAssignmentCreate,
    RoleAssignmentRemove,
    RoleUpdate,
)
from pydantic import ValidationError

from policy import ADMIN, CONDITION_SET_RULES, RESOURCE_SET, ROLES, TASKS, TENANT, USER, USERS
from settings import get_settings

PDP_SYNC_TIMEOUT_SECONDS = 120.0
WRITE_ATTEMPTS = 3


async def _create_or_update(
    label: str,
    create: Callable[[], Awaitable[object]],
    update: Callable[[], Awaitable[object]],
) -> None:
    try:
        await create()
    except PermitAlreadyExistsError:
        await update()
        print(f"updated {label}")
    else:
        print(f"created {label}")


async def write_schema(permit: Permit) -> None:
    """The `tasks` resource and the two roles."""
    resource_update = ResourceUpdate(
        name=TASKS.name,
        description=TASKS.description,
        actions=TASKS.actions,
        attributes=TASKS.attributes,
    )
    await _create_or_update(
        f"resource {TASKS.key}",
        lambda: permit.api.resources.create(TASKS),
        lambda: permit.api.resources.update(TASKS.key, resource_update),
    )
    for role in ROLES:
        update = RoleUpdate(
            name=role.name, description=role.description, permissions=role.permissions
        )
        await _create_or_update(
            f"role {role.key}",
            lambda r=role: permit.api.roles.create(r),
            lambda r=role, u=update: permit.api.roles.update(r.key, u),
        )


async def write_abac_rules(permit: Permit) -> None:
    """The resource set, and the rules that let each role delete the tasks in it."""
    set_update = ConditionSetUpdate(
        name=RESOURCE_SET.name,
        description=RESOURCE_SET.description,
        conditions=RESOURCE_SET.conditions,
    )
    await _create_or_update(
        f"resource set {RESOURCE_SET.key}",
        lambda: permit.api.condition_sets.create(RESOURCE_SET),
        lambda: permit.api.condition_sets.update(RESOURCE_SET.key, set_update),
    )
    for rule in CONDITION_SET_RULES:
        label = f"rule {rule.user_set} -> {rule.permission} on {rule.resource_set}"
        try:
            await permit.api.condition_set_rules.create(rule)
        except PermitAlreadyExistsError:
            print(f"kept {label}")
        else:
            print(f"created {label}")


async def write_users(permit: Permit) -> None:
    """The post's two users, each with exactly its one role in the tenant."""
    for demo in USERS:
        await permit.api.users.sync(demo.user)
        assignments = await permit.api.role_assignments.list(user_key=demo.key, tenant_key=TENANT)
        roles = {assignment.role for assignment in assignments}
        for role in roles - {demo.role}:
            await permit.api.users.unassign_role(
                RoleAssignmentRemove(user=demo.key, role=role, tenant=TENANT)
            )
        if demo.role not in roles:
            await permit.api.users.assign_role(
                RoleAssignmentCreate(user=demo.key, role=demo.role, tenant=TENANT)
            )
        print(f"synced user {demo.key} as {demo.role}")


@dataclass(frozen=True)
class Probe:
    """A check whose answer shows that the PDP has the policy and the users."""

    user: str
    action: str
    attributes: dict[str, Any]
    expected: bool


PROBES: tuple[Probe, ...] = (
    Probe(ADMIN, "post", {}, expected=True),
    Probe(USER, "post", {}, expected=False),
    Probe(USER, "get", {}, expected=True),
    Probe(ADMIN, "delete", {"owner": ADMIN, "checked": True}, expected=True),
    Probe(ADMIN, "delete", {"owner": ADMIN, "checked": False}, expected=False),
    Probe(USER, "delete", {"owner": USER, "checked": True}, expected=True),
    Probe(USER, "delete", {"owner": ADMIN, "checked": True}, expected=False),
)


async def pdp_matches_policy(permit: Permit) -> bool:
    """Whether every probe gets the expected answer from the PDP."""
    for probe in PROBES:
        resource = {"type": TASKS.key, "attributes": probe.attributes}
        if await permit.check(probe.user, probe.action, resource) != probe.expected:
            return False
    return True


async def _poll_pdp(permit: Permit, interval_seconds: float) -> None:
    while True:
        try:
            if await pdp_matches_policy(permit):
                return
        except (PermitConnectionError, TimeoutError) as e:
            print(f"waiting for the PDP: {e}")
        await asyncio.sleep(interval_seconds)


async def wait_for_pdp(
    permit: Permit,
    *,
    limit_seconds: float = PDP_SYNC_TIMEOUT_SECONDS,
    interval_seconds: float = 2.0,
) -> None:
    """Wait until the PDP answers as the policy says.

    Raises:
        TimeoutError: When it still does not after `limit_seconds`.
    """
    try:
        async with asyncio.timeout(limit_seconds):
            await _poll_pdp(permit, interval_seconds)
    except TimeoutError:
        msg = (
            f"The PDP does not answer as the policy says after {limit_seconds:.0f} s. Check that "
            "it runs with the same PERMIT_API_KEY and is connected to PERMIT_API_URL."
        )
        raise TimeoutError(msg) from None
    print("the PDP answers as the policy says")


async def write_policy(permit: Permit) -> None:
    """The schema, the ABAC rules and the users."""
    await write_schema(permit)
    await write_abac_rules(permit)
    await write_users(permit)


async def configure(
    permit: Permit, *, attempts: int = WRITE_ATTEMPTS, retry_delay_seconds: float = 3.0
) -> None:
    """Write everything, then wait for the PDP.

    Every write is safe to repeat, so when the Permit API answers with a server error (5xx), the
    whole policy is written again, up to `attempts` times.

    Raises:
        PermitApiError: On a client error (4xx), or a server error on the last attempt.
    """
    for attempt in range(1, attempts + 1):
        try:
            await write_policy(permit)
            break
        except PermitApiError as e:
            if e.status_code < 500 or attempt == attempts:
                raise
            print(f"Permit API answered {e.status_code}, writing again ({attempt}/{attempts})")
            await asyncio.sleep(retry_delay_seconds)
    await wait_for_pdp(permit)


def main() -> int:
    """Run the setup against the environment in the settings."""
    try:
        settings = get_settings()
    except ValidationError:
        print("Setup failed: set PERMIT_API_KEY (see .env.example)", file=sys.stderr)
        return 1
    permit = Permit(
        token=settings.permit_api_key, api_url=settings.permit_api_url, pdp=settings.permit_pdp_url
    )
    try:
        asyncio.run(configure(permit))
    except PermitApiError as e:
        print(f"Setup failed: Permit API answered {e}", file=sys.stderr)
        return 1
    except TimeoutError as e:
        print(f"Setup failed: {e}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
