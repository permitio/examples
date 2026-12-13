import json
from dataclasses import dataclass, field
from pathlib import Path
from types import SimpleNamespace
from typing import Any, cast

import pytest
from permit import Permit, PermitAlreadyExistsError, PermitApiError, PermitConnectionError

import setup_permit
from policy import CONDITION_SET_RULES, RESOURCE_SET, ROLES, TASKS, USERS
from settings import get_settings
from tests.visual.mock_pdp import decide

MOCK_POLICY = json.loads((Path(__file__).parent / "visual" / "pdp_policy.json").read_text())


def already_exists() -> PermitAlreadyExistsError:
    # The SDK builds it from an HTTP response; the setup only looks at its type.
    return PermitAlreadyExistsError.__new__(PermitAlreadyExistsError)


def api_error(status: int) -> PermitApiError:
    # The SDK builds it from an aiohttp response; the setup only reads its status code.
    error = PermitApiError.__new__(PermitApiError)
    error._response = cast("Any", SimpleNamespace(status=status))
    return error


@dataclass
class FakeEndpoint:
    """One `permit.api.<name>` namespace: records calls, and creates raise 409 for `existing`."""

    name: str
    calls: list[tuple[str, tuple[Any, ...]]]
    existing: set[str]
    assignments: dict[str, list[str]] = field(default_factory=dict[str, list[str]])

    @staticmethod
    def _key(model: Any) -> str:
        return str(getattr(model, "key", None) or f"{model.user_set} {model.permission}")

    async def create(self, model: Any) -> None:
        self.calls.append((f"{self.name}.create", (model,)))
        if self._key(model) in self.existing:
            raise already_exists()

    async def update(self, key: str, model: Any) -> None:
        self.calls.append((f"{self.name}.update", (key, model)))

    async def sync(self, user: Any) -> None:
        self.calls.append((f"{self.name}.sync", (user,)))

    async def list(self, *, user_key: str, tenant_key: str) -> list[Any]:
        assert tenant_key == "default"
        return [SimpleNamespace(role=role) for role in self.assignments.get(user_key, [])]

    async def assign_role(self, assignment: Any) -> None:
        self.calls.append((f"{self.name}.assign_role", (assignment,)))

    async def unassign_role(self, removal: Any) -> None:
        self.calls.append((f"{self.name}.unassign_role", (removal,)))


class FakeApi:
    def __init__(self, existing: set[str] | None = None) -> None:
        self.calls: list[tuple[str, tuple[Any, ...]]] = []
        for name in ("resources", "roles", "condition_sets", "condition_set_rules", "users"):
            setattr(self, name, FakeEndpoint(name, self.calls, existing or set()))
        self.role_assignments = FakeEndpoint("role_assignments", self.calls, set())

    def methods(self) -> list[str]:
        return [method for method, _ in self.calls]


def permit_with(api: FakeApi) -> Permit:
    return cast("Permit", SimpleNamespace(api=api))


async def test_first_run_creates_everything() -> None:
    api = FakeApi()

    await setup_permit.write_schema(permit_with(api))
    await setup_permit.write_abac_rules(permit_with(api))

    assert api.methods() == [
        "resources.create",
        "roles.create",
        "roles.create",
        "condition_sets.create",
        "condition_set_rules.create",
        "condition_set_rules.create",
    ]
    created = [args[0] for _, args in api.calls]
    assert created[0] is TASKS
    assert created[3] is RESOURCE_SET


async def test_second_run_updates_what_exists_and_keeps_the_rules() -> None:
    existing = {TASKS.key, RESOURCE_SET.key} | {role.key for role in ROLES}
    existing |= {f"{rule.user_set} {rule.permission}" for rule in CONDITION_SET_RULES}
    api = FakeApi(existing)

    await setup_permit.write_schema(permit_with(api))
    await setup_permit.write_abac_rules(permit_with(api))

    updates = {(method, args[0]) for method, args in api.calls if method.endswith(".update")}
    assert updates == {
        ("resources.update", "tasks"),
        ("roles.update", "admin"),
        ("roles.update", "user"),
        ("condition_sets.update", "Owned_and_Checked_Tasks"),
    }
    role_updates = [args for method, args in api.calls if method == "roles.update"]
    assert [(key, update.permissions) for key, update in role_updates] == [
        (role.key, role.permissions) for role in ROLES
    ]
    assert "condition_set_rules.update" not in api.methods()


async def test_users_get_exactly_their_one_role() -> None:
    api = FakeApi()
    api.role_assignments.assignments = {"user@permit-todo.app": ["admin", "user"]}

    await setup_permit.write_users(permit_with(api))

    synced = [args[0].key for method, args in api.calls if method == "users.sync"]
    assert synced == [demo.key for demo in USERS]
    removed = [(a[0].user, a[0].role) for m, a in api.calls if m == "users.unassign_role"]
    assert removed == [("user@permit-todo.app", "admin")]
    added = [(a[0].user, a[0].role) for m, a in api.calls if m == "users.assign_role"]
    assert added == [("admin@permit-todo.app", "admin")]


def test_the_policy_matches_the_blog_post() -> None:
    assert set(TASKS.actions or {}) == {"get", "post", "put", "delete"}
    assert set(TASKS.attributes or {}) == {"owner", "checked"}
    assert {role.key: role.permissions for role in ROLES} == {
        "admin": ["tasks:get", "tasks:post", "tasks:put"],
        "user": ["tasks:get"],
    }
    assert RESOURCE_SET.resource_id == "tasks"
    assert {(rule.user_set, rule.permission) for rule in CONDITION_SET_RULES} == {
        ("__autogen_admin", "tasks:delete"),
        ("__autogen_user", "tasks:delete"),
    }


def test_the_mock_pdp_policy_mirrors_policy_py() -> None:
    roles = {role.key: [p.split(":")[1] for p in role.permissions or []] for role in ROLES}
    assert MOCK_POLICY["resource"] == TASKS.key
    assert MOCK_POLICY["roles"] == roles
    assert MOCK_POLICY["users"] == {demo.key: demo.role for demo in USERS}
    rule = MOCK_POLICY["owned_and_checked"]
    assert {f"__autogen_{role}" for role in rule["roles"]} == {
        r.user_set for r in CONDITION_SET_RULES
    }
    assert {f"tasks:{action}" for action in rule["actions"]} == {
        r.permission for r in CONDITION_SET_RULES
    }


@pytest.mark.parametrize("probe", setup_permit.PROBES)
def test_the_mock_pdp_answers_every_probe_as_expected(probe: setup_permit.Probe) -> None:
    resource = {"type": "tasks", "attributes": probe.attributes}
    assert decide(MOCK_POLICY, probe.user, probe.action, resource) is probe.expected


@dataclass
class ScriptedPdp:
    """Answers like the mock PDP, except for the scripted answers it gives first."""

    answers: list[Exception | str]
    checks: int = 0

    async def check(self, user: str, action: str, resource: dict[str, Any]) -> bool:
        self.checks += 1
        answer = self.answers.pop(0) if self.answers else None
        if isinstance(answer, Exception):
            raise answer
        expected = decide(MOCK_POLICY, user, action, resource)
        return not expected if answer == "wrong" else expected


async def test_wait_for_pdp_retries_until_it_answers_as_the_policy_says() -> None:
    pdp = ScriptedPdp([PermitConnectionError("starting"), "wrong"])

    await setup_permit.wait_for_pdp(cast("Permit", pdp), limit_seconds=5, interval_seconds=0)

    assert pdp.checks == 2 + len(setup_permit.PROBES)


async def test_wait_for_pdp_gives_up() -> None:
    pdp = ScriptedPdp(["wrong"] * 1000)

    with pytest.raises(TimeoutError, match="does not answer as the policy says"):
        await setup_permit.wait_for_pdp(
            cast("Permit", pdp), limit_seconds=0.05, interval_seconds=0.01
        )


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


@pytest.mark.parametrize(
    ("failures", "writes", "fails"),
    [
        ([api_error(503)], 2, False),
        ([api_error(422)], 1, True),
        ([api_error(502), api_error(503), api_error(500)], 3, True),
    ],
)
async def test_configure_retries_only_server_errors(
    monkeypatch: pytest.MonkeyPatch, failures: list[PermitApiError], writes: int, fails: bool
) -> None:
    flaky = FlakyWrites(failures)
    monkeypatch.setattr(setup_permit, "write_policy", flaky)
    monkeypatch.setattr(setup_permit, "wait_for_pdp", no_wait)

    if fails:
        with pytest.raises(PermitApiError):
            await setup_permit.configure(permit_with(FakeApi()), retry_delay_seconds=0)
    else:
        await setup_permit.configure(permit_with(FakeApi()), retry_delay_seconds=0)

    assert flaky.writes == writes


@pytest.fixture
def fresh_settings(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Any:
    monkeypatch.chdir(tmp_path)
    monkeypatch.delenv("PERMIT_API_KEY", raising=False)
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


@pytest.mark.usefixtures("fresh_settings")
def test_main_without_an_api_key_says_what_to_set(capsys: pytest.CaptureFixture[str]) -> None:
    assert setup_permit.main() == 1
    assert "set PERMIT_API_KEY" in capsys.readouterr().err


@pytest.mark.usefixtures("fresh_settings")
def test_main_reports_a_timeout(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("PERMIT_API_KEY", "permit_key_test")

    async def times_out(_permit: Permit) -> None:
        raise TimeoutError("PDP never synced")

    monkeypatch.setattr(setup_permit, "configure", times_out)

    assert setup_permit.main() == 1
    assert "Setup failed: PDP never synced" in capsys.readouterr().err
