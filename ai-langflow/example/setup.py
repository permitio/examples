"""Write the demo's ReBAC policy (`example/policy.py`) to a Permit environment.

Creates what is missing and updates what is there, so it is safe to run again. Then it waits until
the PDP answers as the policy says, so the chat never runs against a half-synced PDP.

    uv run python -m example.setup
"""

import asyncio
import sys
from collections.abc import Awaitable, Callable

from permit import (
    Permit,
    PermitAlreadyExistsError,
    PermitApiError,
    PermitConnectionError,
)

from example import policy
from example.settings import get_settings

PDP_SYNC_TIMEOUT_SECONDS = 120.0
WRITE_ATTEMPTS = 3


async def _create_or_update(
    label: str,
    create: Callable[[], Awaitable[object]],
    update: Callable[[], Awaitable[object]] | None = None,
) -> None:
    try:
        await create()
    except PermitAlreadyExistsError:
        if update is None:
            print(f'kept {label}')
            return
        await update()
        print(f'updated {label}')
    else:
        print(f'created {label}')


async def write_schema(permit: Permit) -> None:
    """Resource types, their `parent` relations, and their roles with the derivations."""
    for resource in policy.RESOURCES:
        body = {
            'name': resource.name,
            'actions': {action: {'name': action} for action in resource.actions},
        }
        await _create_or_update(
            f'resource {resource.key}',
            lambda r=resource, b=body: permit.api.resources.create({'key': r.key, **b}),
            lambda r=resource, b=body: permit.api.resources.update(r.key, b),
        )
    for resource in policy.RESOURCES:
        if resource.parent is None:
            continue
        relation = {'key': policy.PARENT, 'name': 'Parent', 'subject_resource': resource.parent}
        await _create_or_update(
            f'relation {resource.parent} is {policy.PARENT} of {resource.key}',
            lambda r=resource, b=relation: permit.api.resource_relations.create(r.key, b),
        )
    parent_of = {r.key: r.parent for r in policy.RESOURCES}
    for role in policy.ROLES:
        body: dict[str, object] = {'name': role.key, 'permissions': list(role.permissions)}
        if role.derived_from is not None:
            body['granted_to'] = {
                'users_with_role': [
                    {
                        'role': role.derived_from,
                        'on_resource': parent_of[role.resource],
                        'linked_by_relation': policy.PARENT,
                    }
                ]
            }
        await _create_or_update(
            f'role {role.resource}#{role.key}',
            lambda r=role, b=body: permit.api.resource_roles.create(
                r.resource, {'key': r.key, **b}
            ),
            lambda r=role, b=body: permit.api.resource_roles.update(r.resource, r.key, b),
        )


async def write_instances(permit: Permit) -> None:
    """The medical centers, visits and diagnoses, and the `parent` tuple of each child."""
    for instance in policy.INSTANCES:
        body = {'key': instance.key, 'resource': instance.resource, 'tenant': policy.TENANT}
        await _create_or_update(
            f'instance {instance.ref}',
            lambda b=body: permit.api.resource_instances.create(b),
        )
    for instance in policy.INSTANCES:
        if instance.parent is None:
            continue
        body = {
            'subject': instance.parent,
            'relation': policy.PARENT,
            'object': instance.ref,
            'tenant': policy.TENANT,
        }
        await _create_or_update(
            f'tuple {instance.parent} {policy.PARENT} {instance.ref}',
            lambda b=body: permit.api.relationship_tuples.create(b),
        )


async def write_users(permit: Permit) -> None:
    """The demo users and their instance roles."""
    for user in policy.USERS:
        await permit.api.users.sync(
            {'key': user.key, 'email': user.key, 'first_name': user.first_name}
        )
        print(f'synced user {user.key}')
        for role, instance in user.roles:
            body = {
                'user': user.key,
                'role': role,
                'resource_instance': instance,
                'tenant': policy.TENANT,
            }
            await _create_or_update(
                f'role {role} on {instance} for {user.key}',
                lambda b=body: permit.api.role_assignments.assign(b),
            )


async def write_policy(permit: Permit) -> None:
    """The schema, the instances and the users."""
    await write_schema(permit)
    await write_instances(permit)
    await write_users(permit)


async def pdp_mismatches(permit: Permit) -> list[str]:
    """Each `view` check on a diagnosis whose PDP answer differs from the policy's."""
    mismatches: list[str] = []
    for user in policy.USERS:
        expected = policy.viewable(user)
        for key in policy.DIAGNOSIS_TEXTS:
            resource = {'type': policy.DIAGNOSIS, 'key': key, 'tenant': policy.TENANT}
            allowed = await permit.check(user.key, policy.VIEW, resource)
            if allowed != (key in expected):
                mismatches.append(f'{user.key} view {policy.DIAGNOSIS}:{key} -> {allowed}')
    return mismatches


async def wait_for_pdp(
    permit: Permit,
    *,
    limit_seconds: float = PDP_SYNC_TIMEOUT_SECONDS,
    interval_seconds: float = 2.0,
) -> None:
    """Wait until the PDP answers every diagnosis check as the policy says.

    Raises:
        TimeoutError: When it still does not after `limit_seconds`.
    """
    mismatches = ['no answer from the PDP yet']
    try:
        async with asyncio.timeout(limit_seconds):
            while True:
                try:
                    mismatches = await pdp_mismatches(permit)
                except (PermitConnectionError, TimeoutError) as e:
                    mismatches = [f'waiting for the PDP: {e}']
                if not mismatches:
                    break
                await asyncio.sleep(interval_seconds)
    except TimeoutError:
        msg = (
            f'The PDP does not answer as the policy says after {limit_seconds:.0f} s '
            f'({"; ".join(mismatches)}). Check that it runs with the same PERMIT_API_KEY and is '
            'connected to PERMIT_API_URL.'
        )
        raise TimeoutError(msg) from None
    print('the PDP answers as the policy says')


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
