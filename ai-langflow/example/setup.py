"""Write the tutorial's policy and test users (`example/policy.py`) to a Permit environment.

Creates what is missing and updates what is there, so it is safe to run again. Then it waits until
the PDP answers as the policy says, so the flows never run against a half-synced PDP.

    uv run python -m example.setup
"""

import asyncio
import sys
from collections.abc import Awaitable, Callable
from dataclasses import dataclass

from permit import (
    ConditionSetUpdate,
    Permit,
    PermitAlreadyExistsError,
    PermitApiError,
    PermitConnectionError,
    ResourceAttributeUpdate,
    ResourceUpdate,
)

from example.policy import (
    CONDITION_SET_RULES,
    RESOURCES,
    USER_ATTRIBUTES,
    USER_SETS,
    USERS,
)
from example.settings import get_settings

USER_RESOURCE = '__user'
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
        print(f'updated {label}')
    else:
        print(f'created {label}')


async def write_schema(permit: Permit) -> None:
    """Resources and user attributes."""
    for resource in RESOURCES:
        update = ResourceUpdate(
            name=resource.name, actions=resource.actions, attributes=resource.attributes
        )
        await _create_or_update(
            f'resource {resource.key}',
            lambda r=resource: permit.api.resources.create(r),
            lambda r=resource, u=update: permit.api.resources.update(r.key, u),
        )
    for attribute in USER_ATTRIBUTES:
        update = ResourceAttributeUpdate(description=attribute.description)
        await _create_or_update(
            f'user attribute {attribute.key}',
            lambda a=attribute: permit.api.resource_attributes.create(USER_RESOURCE, a),
            lambda a=attribute, u=update: permit.api.resource_attributes.update(
                USER_RESOURCE, a.key, u
            ),
        )


async def write_abac_rules(permit: Permit) -> None:
    """The user sets, and the rules that grant each user set its actions."""
    for user_set in USER_SETS:
        update = ConditionSetUpdate(name=user_set.name, conditions=user_set.conditions)
        await _create_or_update(
            f'user set {user_set.key}',
            lambda c=user_set: permit.api.condition_sets.create(c),
            lambda c=user_set, u=update: permit.api.condition_sets.update(c.key, u),
        )
    for rule in CONDITION_SET_RULES:
        label = f'rule {rule.user_set} -> {rule.permission}'
        try:
            await permit.api.condition_set_rules.create(rule)
        except PermitAlreadyExistsError:
            print(f'kept {label}')
        else:
            print(f'created {label}')


async def write_users(permit: Permit) -> None:
    """The test users with their attributes. The user sets give them their permissions."""
    for user in USERS:
        await permit.api.users.sync(user)
        print(f'synced user {user.key}')


@dataclass(frozen=True)
class Probe:
    """A check whose answer shows that the PDP has the policy and the users."""

    user: str
    action: str
    resource: str
    expected: bool


PROBES: tuple[Probe, ...] = (
    Probe('user-001', 'search', 'flight', expected=True),
    Probe('user-001', 'info', 'flight', expected=True),
    Probe('user-001', 'create', 'booking', expected=True),
    Probe('user-001', 'cancel', 'booking', expected=True),
    Probe('user-002', 'search', 'flight', expected=False),
    Probe('user-002', 'create', 'booking', expected=False),
)


async def pdp_matches_policy(permit: Permit) -> bool:
    """Whether every probe gets the expected answer from the PDP."""
    for probe in PROBES:
        allowed = await permit.check(probe.user, probe.action, probe.resource)
        if allowed != probe.expected:
            return False
    return True


async def _poll_pdp(permit: Permit, interval_seconds: float) -> None:
    while True:
        try:
            if await pdp_matches_policy(permit):
                return
        except (PermitConnectionError, TimeoutError) as e:
            print(f'waiting for the PDP: {e}')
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
            f'The PDP does not answer as the policy says after {limit_seconds:.0f} s. Check that '
            'it runs with the same PERMIT_API_KEY and is connected to PERMIT_API_URL.'
        )
        raise TimeoutError(msg) from None
    print('the PDP answers as the policy says')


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
            print(f'Permit API answered {e.status_code}, writing again ({attempt}/{attempts})')
            await asyncio.sleep(retry_delay_seconds)
    await wait_for_pdp(permit)


def main() -> int:
    """Run the setup against the environment in the settings."""
    try:
        settings = get_settings()
    except ValueError as e:
        print(f'Setup failed: {e}', file=sys.stderr)
        return 1
    permit = Permit(
        token=settings.permit_api_key, api_url=settings.permit_api_url, pdp=settings.pdp_url
    )
    try:
        asyncio.run(configure(permit))
    except PermitApiError as e:
        print(f'Setup failed: Permit API answered {e}', file=sys.stderr)
        return 1
    except TimeoutError as e:
        print(f'Setup failed: {e}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
