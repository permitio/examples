from dataclasses import dataclass, field
from types import SimpleNamespace
from typing import Any, cast

import pytest
from permit import Permit, PermitAlreadyExistsError, PermitApiError, PermitConnectionError

from example import setup
from example.policy import (
    CONDITION_SET_RULES,
    GRANTS,
    RESOURCES,
    USER_ATTRIBUTES,
    USER_SETS,
    USERS,
)


def already_exists() -> PermitAlreadyExistsError:
    # The SDK builds it from an HTTP response; the setup only looks at its type.
    return PermitAlreadyExistsError.__new__(PermitAlreadyExistsError)


def api_error(status: int) -> PermitApiError:
    # The SDK builds it from an aiohttp response; the setup only reads its status code.
    error = PermitApiError.__new__(PermitApiError)
    error._response = cast('Any', SimpleNamespace(status=status))
    error._body = {'message': f'answered {status}'}
    return error


@dataclass
class FakeEndpoint:
    """One `permit.api.<name>` namespace: records calls; creates raise 409 for `existing` keys."""

    name: str
    calls: list[tuple[str, tuple[Any, ...]]]
    existing: set[str] = field(default_factory=set[str])

    def _key(self, model: Any) -> str:
        return str(getattr(model, 'key', None) or f'{model.user_set}->{model.permission}')

    async def create(self, *args: Any) -> None:
        self.calls.append((f'{self.name}.create', args))
        if self._key(args[-1]) in self.existing:
            raise already_exists()

    async def update(self, *args: Any) -> None:
        self.calls.append((f'{self.name}.update', args))

    async def sync(self, user: Any) -> None:
        self.calls.append((f'{self.name}.sync', (user,)))


class FakeApi:
    NAMES = (
        'resources',
        'resource_attributes',
        'condition_sets',
        'condition_set_rules',
        'users',
    )

    def __init__(self, existing: set[str] | None = None) -> None:
        self.calls: list[tuple[str, tuple[Any, ...]]] = []
        for name in self.NAMES:
            setattr(self, name, FakeEndpoint(name, self.calls, existing or set()))

    def methods(self) -> list[str]:
        return [method for method, _ in self.calls]


def permit_with(api: FakeApi) -> Permit:
    return cast('Permit', SimpleNamespace(api=api))


async def test_first_run_creates_everything() -> None:
    api = FakeApi()

    await setup.write_policy(permit_with(api))

    creates = [method for method in api.methods() if method.endswith('.create')]
    assert len(creates) == (
        len(RESOURCES) + len(USER_ATTRIBUTES) + len(USER_SETS) + len(CONDITION_SET_RULES)
    )
    assert [m for m in api.methods() if m.endswith('.update')] == []
    attribute_calls = [args for method, args in api.calls if method.startswith('resource_attr')]
    assert {args[0] for args in attribute_calls} == {'__user'}
    synced = [args[0].key for method, args in api.calls if method == 'users.sync']
    assert synced == ['user-001', 'user-002']


async def test_second_run_updates_what_exists() -> None:
    existing = {r.key for r in RESOURCES} | {a.key for a in USER_ATTRIBUTES}
    existing |= {s.key for s in USER_SETS}
    existing |= {f'{rule.user_set}->{rule.permission}' for rule in CONDITION_SET_RULES}
    api = FakeApi(existing)

    await setup.write_policy(permit_with(api))

    updated = [args[0] for method, args in api.calls if method.endswith('.update')]
    assert updated == [
        *(r.key for r in RESOURCES),
        *('__user' for _ in USER_ATTRIBUTES),
        *(s.key for s in USER_SETS),
    ]
    assert 'condition_set_rules.update' not in api.methods()


def test_every_grant_names_a_defined_user_set_and_action() -> None:
    actions = {r.key: set(r.actions or {}) for r in RESOURCES}
    user_sets = {s.key for s in USER_SETS}
    for rule in CONDITION_SET_RULES:
        resource, action = rule.permission.split(':')
        assert rule.user_set in user_sets
        assert rule.resource_set == resource
        assert action in actions[resource]
    assert set(GRANTS) == user_sets


def test_the_tutorial_users_match_their_user_sets() -> None:
    by_key = {user.key: user.attributes or {} for user in USERS}

    assert by_key['user-001'] == {
        'membership_tier': ['premium'],
        'region': 'domestic',
        'verified': True,
    }
    assert by_key['user-002'] == {
        'membership_tier': ['basic'],
        'region': 'international',
        'verified': False,
    }


def test_the_array_attribute_uses_array_contains() -> None:
    sensitive = next(s for s in USER_SETS if s.key == 'sensitive_data_access')

    assert sensitive.conditions == {
        'allOf': [{'user.membership_tier': {'array_contains': 'premium'}}]
    }


@dataclass
class ScriptedPdp:
    """Answers the probes as the policy says, except for the scripted answers it gives first."""

    answers: list[Any]
    checks: int = 0

    async def check(self, user: str, action: str, resource: str) -> bool:
        self.checks += 1
        answer = self.answers.pop(0) if self.answers else None
        if isinstance(answer, Exception):
            raise answer
        expected = self._expected(user, action, resource)
        return not expected if answer == 'wrong' else expected

    @staticmethod
    def _expected(user: str, action: str, resource: str) -> bool:
        for probe in setup.PROBES:
            if (probe.user, probe.action, probe.resource) == (user, action, resource):
                return probe.expected
        pytest.fail(f'unexpected check {user} {action} {resource}')


async def test_wait_for_pdp_retries_until_it_answers_as_the_policy_says() -> None:
    pdp = ScriptedPdp([PermitConnectionError('starting'), 'wrong'])

    await setup.wait_for_pdp(cast('Permit', pdp), limit_seconds=5, interval_seconds=0)

    assert pdp.checks == 2 + len(setup.PROBES)


async def test_wait_for_pdp_gives_up() -> None:
    pdp = ScriptedPdp(['wrong'] * 1000)

    with pytest.raises(TimeoutError, match='does not answer as the policy says'):
        await setup.wait_for_pdp(cast('Permit', pdp), limit_seconds=0.05, interval_seconds=0.01)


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


@pytest.fixture
def flaky(monkeypatch: pytest.MonkeyPatch) -> FlakyWrites:
    writes = FlakyWrites([])
    monkeypatch.setattr(setup, 'write_policy', writes)
    monkeypatch.setattr(setup, 'wait_for_pdp', no_wait)
    return writes


async def test_configure_writes_again_after_a_server_error(flaky: FlakyWrites) -> None:
    flaky.failures = [api_error(503)]

    await setup.configure(permit_with(FakeApi()), retry_delay_seconds=0)

    assert flaky.writes == 2


async def test_configure_does_not_retry_a_client_error(flaky: FlakyWrites) -> None:
    flaky.failures = [api_error(422)]

    with pytest.raises(PermitApiError):
        await setup.configure(permit_with(FakeApi()), retry_delay_seconds=0)

    assert flaky.writes == 1


async def test_configure_gives_up_after_the_last_attempt(flaky: FlakyWrites) -> None:
    flaky.failures = [api_error(502), api_error(503), api_error(500)]

    with pytest.raises(PermitApiError):
        await setup.configure(permit_with(FakeApi()), attempts=3, retry_delay_seconds=0)

    assert flaky.writes == 3


def test_main_needs_an_api_key(monkeypatch: pytest.MonkeyPatch, capsys: Any) -> None:
    monkeypatch.setenv('PERMIT_API_KEY', ' ')

    assert setup.main() == 1
    assert 'Set PERMIT_API_KEY' in capsys.readouterr().err


def test_main_reports_a_timeout(monkeypatch: pytest.MonkeyPatch, capsys: Any) -> None:
    monkeypatch.setenv('PERMIT_API_KEY', 'test-key')

    async def times_out(_permit: Permit) -> None:
        raise TimeoutError('PDP never synced')

    monkeypatch.setattr(setup, 'configure', times_out)

    assert setup.main() == 1
    assert 'Setup failed: PDP never synced' in capsys.readouterr().err


def test_main_reports_an_api_error(monkeypatch: pytest.MonkeyPatch, capsys: Any) -> None:
    monkeypatch.setenv('PERMIT_API_KEY', 'test-key')

    async def rejected(_permit: Permit) -> None:
        raise api_error(401)

    monkeypatch.setattr(setup, 'configure', rejected)

    assert setup.main() == 1
    assert 'Setup failed: Permit API answered 401 API Error' in capsys.readouterr().err
