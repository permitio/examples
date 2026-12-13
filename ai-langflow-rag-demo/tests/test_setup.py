from dataclasses import dataclass
from types import SimpleNamespace
from typing import Any, cast

import pytest
from permit import Permit, PermitAlreadyExistsError, PermitApiError, PermitConnectionError

from example import policy, setup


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
    """One `permit.api.<name>` namespace: records calls; with `exists`, creates answer 409."""

    name: str
    calls: list[tuple[str, tuple[Any, ...]]]
    exists: bool

    async def _write(self, method: str, args: tuple[Any, ...]) -> None:
        self.calls.append((f'{self.name}.{method}', args))
        if self.exists and method in {'create', 'assign'}:
            raise already_exists()

    async def create(self, *args: Any) -> None:
        await self._write('create', args)

    async def update(self, *args: Any) -> None:
        await self._write('update', args)

    async def sync(self, *args: Any) -> None:
        await self._write('sync', args)

    async def assign(self, *args: Any) -> None:
        await self._write('assign', args)


class FakeApi:
    NAMES = (
        'resources',
        'resource_relations',
        'resource_roles',
        'resource_instances',
        'relationship_tuples',
        'users',
        'role_assignments',
    )

    def __init__(self, *, exists: bool = False) -> None:
        self.calls: list[tuple[str, tuple[Any, ...]]] = []
        for name in self.NAMES:
            setattr(self, name, FakeEndpoint(name, self.calls, exists))

    def args_of(self, method: str) -> list[tuple[Any, ...]]:
        return [args for name, args in self.calls if name == method]


def permit_with(api: FakeApi) -> Permit:
    return cast('Permit', SimpleNamespace(api=api))


async def test_first_run_creates_the_whole_policy():
    api = FakeApi()

    await setup.write_policy(permit_with(api))

    assert [body['key'] for (body,) in api.args_of('resources.create')] == [
        'Medical_Center',
        'Visit',
        'Diagnosis',
    ]
    assert api.args_of('resource_relations.create') == [
        ('Visit', {'key': 'parent', 'name': 'Parent', 'subject_resource': 'Medical_Center'}),
        ('Diagnosis', {'key': 'parent', 'name': 'Parent', 'subject_resource': 'Visit'}),
    ]
    assert len(api.args_of('resource_instances.create')) == len(policy.INSTANCES)
    assert [body['object'] for (body,) in api.args_of('relationship_tuples.create')] == [
        i.ref for i in policy.INSTANCES if i.parent
    ]
    assert [body['key'] for (body,) in api.args_of('users.sync')] == [u.key for u in policy.USERS]
    assert not [name for name, _ in api.calls if name.endswith('.update')]


async def test_derived_roles_are_granted_through_the_parent_relation():
    api = FakeApi()

    await setup.write_policy(permit_with(api))

    roles = {
        (resource, body['key']): body for resource, body in api.args_of('resource_roles.create')
    }
    assert roles[('Diagnosis', 'Patient')] == {
        'key': 'Patient',
        'name': 'Patient',
        'permissions': ['view'],
        'granted_to': {
            'users_with_role': [
                {'role': 'Patient', 'on_resource': 'Visit', 'linked_by_relation': 'parent'}
            ]
        },
    }
    assert roles[('Visit', 'Doctor')]['granted_to']['users_with_role'][0]['on_resource'] == (
        'Medical_Center'
    )
    assert 'granted_to' not in roles[('Medical_Center', 'Doctor')]
    assert 'granted_to' not in roles[('Visit', 'Patient')]


async def test_users_get_their_instance_roles():
    api = FakeApi()

    await setup.write_policy(permit_with(api))

    assert [
        (body['user'], body['role'], body['resource_instance'])
        for (body,) in api.args_of('role_assignments.assign')
    ] == [
        ('bartosz@health.app', 'Doctor', 'Medical_Center:Warsaw'),
        ('gabriel@health.app', 'Patient', 'Visit:Morning-Visit'),
        ('gabriel@health.app', 'Patient', 'Visit:Evening-Visit'),
        ('olga@health.app', 'Patient', 'Visit:Afternoon-Visit'),
    ]


async def test_second_run_updates_the_schema_and_keeps_the_rest(capsys):
    api = FakeApi(exists=True)

    await setup.write_policy(permit_with(api))

    assert [args[0] for args in api.args_of('resources.update')] == [
        r.key for r in policy.RESOURCES
    ]
    assert [args[:2] for args in api.args_of('resource_roles.update')] == [
        (r.resource, r.key) for r in policy.ROLES
    ]
    output = capsys.readouterr().out
    assert 'kept tuple Medical_Center:Warsaw parent Visit:Afternoon-Visit' in output
    assert 'kept role Doctor on Medical_Center:Warsaw for bartosz@health.app' in output


def fake_pdp(answers: dict[tuple[str, str], bool] | None = None, *, fail: bool = False):
    """A `permit.check` that answers like the policy, except for the keys in `answers`."""

    async def check(user: str, action: str, resource: dict[str, str]) -> bool:
        if fail:
            raise PermitConnectionError('connection refused')
        key = (user, resource['key'])
        if answers and key in answers:
            return answers[key]
        return resource['key'] in policy.viewable(policy.user(user))

    return cast('Permit', SimpleNamespace(check=check))


async def test_pdp_that_matches_the_policy_has_no_mismatches():
    assert await setup.pdp_mismatches(fake_pdp()) == []


async def test_pdp_mismatches_name_the_check():
    permit = fake_pdp({('olga@health.app', 'Diabetes'): True})

    assert await setup.pdp_mismatches(permit) == ['olga@health.app view Diagnosis:Diabetes -> True']


async def test_wait_for_pdp_times_out_naming_what_differs():
    permit = fake_pdp({('bartosz@health.app', 'Virus'): False})

    with pytest.raises(TimeoutError, match=r'bartosz@health\.app view Diagnosis:Virus -> False'):
        await setup.wait_for_pdp(permit, limit_seconds=0.2, interval_seconds=0.05)


async def test_wait_for_pdp_times_out_when_the_pdp_is_unreachable():
    with pytest.raises(TimeoutError, match='waiting for the PDP: connection refused'):
        await setup.wait_for_pdp(fake_pdp(fail=True), limit_seconds=0.2, interval_seconds=0.05)


class FlakyPermit:
    """Fails `write_policy` with the given statuses, then succeeds."""

    def __init__(self, statuses: list[int]) -> None:
        self.statuses = statuses
        self.writes = 0


@pytest.fixture
def flaky(monkeypatch: pytest.MonkeyPatch):
    def make(statuses: list[int]) -> FlakyPermit:
        state = FlakyPermit(statuses)

        async def write_policy(permit: Permit) -> None:
            state.writes += 1
            if state.statuses:
                raise api_error(state.statuses.pop(0))

        async def wait_for_pdp(permit: Permit) -> None:
            return None

        monkeypatch.setattr(setup, 'write_policy', write_policy)
        monkeypatch.setattr(setup, 'wait_for_pdp', wait_for_pdp)
        return state

    return make


async def test_configure_writes_again_after_a_server_error(flaky):
    state = flaky([502])

    await setup.configure(cast('Permit', None), retry_delay_seconds=0)

    assert state.writes == 2


async def test_configure_gives_up_after_the_last_attempt(flaky):
    state = flaky([500, 500, 500])

    with pytest.raises(PermitApiError):
        await setup.configure(cast('Permit', None), retry_delay_seconds=0)
    assert state.writes == 3


async def test_configure_stops_at_a_client_error(flaky):
    state = flaky([403])

    with pytest.raises(PermitApiError):
        await setup.configure(cast('Permit', None), retry_delay_seconds=0)
    assert state.writes == 1


def test_main_without_an_api_key_fails_with_a_hint(monkeypatch, capsys):
    monkeypatch.delenv('PERMIT_API_KEY', raising=False)

    assert setup.main() == 1
    assert 'Set PERMIT_API_KEY' in capsys.readouterr().err
