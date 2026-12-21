from dataclasses import dataclass, field
from types import SimpleNamespace
from typing import Any, cast

import pytest
from permit import (
    Permit,
    PermitAlreadyExistsError,
    PermitApiError,
    PermitConnectionError,
    RoleAssignmentRead,
)

from example import config
from example.policy import (
    CONDITION_SET_RULES,
    RESOURCE_SETS,
    RESOURCES,
    ROLES,
    USER_ATTRIBUTES,
    USER_SETS,
    USERS,
)


def already_exists() -> PermitAlreadyExistsError:
    # The SDK builds it from an HTTP response; the setup only looks at its type.
    return PermitAlreadyExistsError.__new__(PermitAlreadyExistsError)


@dataclass
class FakeEndpoint:
    """One `permit.api.<name>` namespace: records calls, and creates raise 409 for `existing`."""

    name: str
    calls: list[tuple[str, tuple[Any, ...]]]
    existing: set[str] = field(default_factory=set[str])
    assignments: dict[str, list[str]] = field(default_factory=dict[str, list[str]])

    def _key(self, args: tuple[Any, ...]) -> str:
        model = args[-1]
        return str(getattr(model, 'key', None) or getattr(model, 'user_set', '') + model.permission)

    async def create(self, *args: Any) -> None:
        self.calls.append((f'{self.name}.create', args))
        if self._key(args) in self.existing:
            raise already_exists()

    async def update(self, *args: Any) -> None:
        self.calls.append((f'{self.name}.update', args))

    async def sync(self, user: Any) -> None:
        self.calls.append((f'{self.name}.sync', (user,)))

    async def list(self, *, user_key: str, tenant_key: str) -> list[RoleAssignmentRead]:
        return [
            cast('RoleAssignmentRead', type('Assignment', (), {'role': role}))
            for role in self.assignments.get(user_key, [])
        ]

    async def assign_role(self, assignment: Any) -> None:
        self.calls.append((f'{self.name}.assign_role', (assignment,)))

    async def unassign_role(self, removal: Any) -> None:
        self.calls.append((f'{self.name}.unassign_role', (removal,)))


class FakeApi:
    def __init__(self, existing: set[str] | None = None) -> None:
        self.calls: list[tuple[str, tuple[Any, ...]]] = []
        names = (
            'resources',
            'resource_attributes',
            'roles',
            'condition_sets',
            'condition_set_rules',
            'users',
            'role_assignments',
        )
        for name in names:
            setattr(self, name, FakeEndpoint(name, self.calls, existing or set()))

    def methods(self) -> list[str]:
        return [method for method, _ in self.calls]


class FakePermit:
    def __init__(self, api: FakeApi) -> None:
        self.api = api


def permit_with(api: FakeApi) -> Permit:
    return cast('Permit', FakePermit(api))


async def test_first_run_creates_everything() -> None:
    api = FakeApi()

    await config.write_schema(permit_with(api))
    await config.write_abac_rules(permit_with(api))

    expected_creates = (
        len(RESOURCES)
        + len(USER_ATTRIBUTES)
        + len(ROLES)
        + len(USER_SETS)
        + len(RESOURCE_SETS)
        + len(CONDITION_SET_RULES)
    )
    assert api.methods() == [method for method in api.methods() if method.endswith('.create')]
    assert len(api.calls) == expected_creates
    attribute_calls = [args for method, args in api.calls if method.startswith('resource_attr')]
    assert {args[0] for args in attribute_calls} == {'__user'}


async def test_second_run_updates_what_exists() -> None:
    existing = {resource.key for resource in RESOURCES} | {role.key for role in ROLES}
    existing |= {rule.user_set + rule.permission for rule in CONDITION_SET_RULES}
    api = FakeApi(existing)

    await config.write_schema(permit_with(api))
    await config.write_abac_rules(permit_with(api))

    updates = [args for method, args in api.calls if method.endswith('.update')]
    assert [args[0] for args in updates[: len(RESOURCES)]] == [r.key for r in RESOURCES]
    role_updates = [args for method, args in api.calls if method == 'roles.update']
    assert [(key, update.permissions) for key, update in role_updates] == [
        (role.key, role.permissions) for role in ROLES
    ]
    assert 'condition_set_rules.update' not in api.methods()


async def test_users_get_exactly_their_one_role() -> None:
    api = FakeApi()
    endpoint = cast('FakeEndpoint', api.role_assignments)  # ty: ignore[missing-attribute]
    endpoint.assignments = {
        'user@example.com': ['premium_user'],
        'cautious@example.com': ['restricted_user'],
    }

    await config.write_users(permit_with(api))

    synced = [args[0].key for method, args in api.calls if method == 'users.sync']
    assert synced == [user.key for user in USERS]
    removed = [(a[0].user, a[0].role) for m, a in api.calls if m == 'users.unassign_role']
    assert removed == [('cautious@example.com', 'restricted_user')]
    added = [(a[0].user, a[0].role) for m, a in api.calls if m == 'users.assign_role']
    assert added == [
        ('cautious@example.com', 'premium_user'),
        ('restricted@example.com', 'restricted_user'),
    ]
    assert {a[0].tenant for m, a in api.calls if m.startswith('users.') and 'role' in m} == {
        'default'
    }


def test_no_role_is_granted_receive_or_read_on_a_whole_resource_type() -> None:
    # Such a grant allows every check on the type, and the attribute rules would decide nothing.
    for role in ROLES:
        for permission in role.permissions or []:
            assert not permission.startswith(('financial_advice:', 'financial_document:'))


def test_every_rule_names_a_defined_set_and_action() -> None:
    user_sets = {s.key for s in USER_SETS} | {f'__autogen_{r.key}' for r in ROLES}
    resource_sets = {s.key: str(s.resource_id) for s in RESOURCE_SETS}
    actions = {r.key: set(r.actions) for r in RESOURCES}
    for rule in CONDITION_SET_RULES:
        resource, action = rule.permission.split(':')
        assert rule.user_set in user_sets
        assert resource_sets[rule.resource_set] == resource
        assert action in actions[resource]


@dataclass
class ScriptedPdp:
    answers: list[Any]
    checks: int = 0

    async def check(self, user: str, action: str, resource: dict[str, Any]) -> bool:
        self.checks += 1
        answer = self.answers.pop(0) if self.answers else None
        if isinstance(answer, Exception):
            raise answer
        if answer == 'wrong':
            return not self._expected(user, action)
        return self._expected(user, action)

    @staticmethod
    def _expected(user: str, action: str) -> bool:
        for probe in config.PROBES:
            if (probe.user, probe.action) == (user, action):
                return probe.expected
        pytest.fail(f'unexpected check {user} {action}')


async def test_wait_for_pdp_retries_until_it_answers_as_the_policy_says() -> None:
    pdp = ScriptedPdp([PermitConnectionError('starting'), 'wrong'])

    await config.wait_for_pdp(cast('Permit', pdp), limit_seconds=5, interval_seconds=0)

    assert pdp.checks == 2 + len(config.PROBES)


async def test_wait_for_pdp_gives_up() -> None:
    pdp = ScriptedPdp(['wrong'] * 1000)

    with pytest.raises(TimeoutError, match='does not answer as the policy says'):
        await config.wait_for_pdp(cast('Permit', pdp), limit_seconds=0.05, interval_seconds=0.01)


def test_main_reports_a_timeout(monkeypatch: pytest.MonkeyPatch, capsys: Any) -> None:
    monkeypatch.setenv('PERMIT_API_KEY', 'test-key')
    config.get_settings.cache_clear()

    async def times_out(_permit: Permit) -> None:
        raise TimeoutError('PDP never synced')

    monkeypatch.setattr(config, 'configure', times_out)

    assert config.main() == 1
    assert 'Setup failed: PDP never synced' in capsys.readouterr().err
    config.get_settings.cache_clear()


def api_error(status: int) -> PermitApiError:
    # The SDK builds it from an aiohttp response; the setup only reads its status code.
    error = PermitApiError.__new__(PermitApiError)
    error._response = cast('Any', SimpleNamespace(status=status))
    return error


@dataclass
class FlakyWrites:
    failures: list[PermitApiError]
    writes: int = 0

    async def __call__(self, _permit: Permit) -> None:
        self.writes += 1
        if self.failures:
            raise self.failures.pop(0)


async def no_wait(_permit: Permit) -> None:
    return None


async def test_configure_writes_again_after_a_server_error(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    writes = FlakyWrites([api_error(503)])
    monkeypatch.setattr(config, 'write_policy', writes)
    monkeypatch.setattr(config, 'wait_for_pdp', no_wait)

    await config.configure(permit_with(FakeApi()), retry_delay_seconds=0)

    assert writes.writes == 2


async def test_configure_does_not_retry_a_client_error(monkeypatch: pytest.MonkeyPatch) -> None:
    writes = FlakyWrites([api_error(422)])
    monkeypatch.setattr(config, 'write_policy', writes)
    monkeypatch.setattr(config, 'wait_for_pdp', no_wait)

    with pytest.raises(PermitApiError):
        await config.configure(permit_with(FakeApi()), retry_delay_seconds=0)

    assert writes.writes == 1


async def test_configure_gives_up_after_the_last_attempt(monkeypatch: pytest.MonkeyPatch) -> None:
    writes = FlakyWrites([api_error(502), api_error(503), api_error(500)])
    monkeypatch.setattr(config, 'write_policy', writes)
    monkeypatch.setattr(config, 'wait_for_pdp', no_wait)

    with pytest.raises(PermitApiError):
        await config.configure(permit_with(FakeApi()), attempts=3, retry_delay_seconds=0)

    assert writes.writes == 3
