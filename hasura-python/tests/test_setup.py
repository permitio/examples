import re
from types import SimpleNamespace

import pytest
from argon2 import PasswordHasher
from pydantic import SecretStr

import setup_example as setup
from config import Settings
from tests.conftest import FakeHasura, FakePermit, already_exists, not_found


def test_ensure_policy_creates_the_resource_and_both_roles_in_an_empty_environment(
    permit: FakePermit,
) -> None:
    permit.errors["resources.get"] = not_found()

    setup.ensure_policy(permit.as_sdk())

    assert permit.calls_named("resources.create") == [
        ({"key": "animals", "name": "Animals", "actions": {"list": {"name": "List"}}},)
    ]
    assert [args[0]["key"] for args in permit.calls_named("roles.create")] == ["admin", "member"]
    assert permit.calls_named("roles.assign_permissions") == [("admin", ["animals:list"])]


def test_ensure_policy_runs_again_without_creating_twice_or_touching_member(
    permit: FakePermit,
) -> None:
    permit.results["resources.get"] = SimpleNamespace(actions={"list": object()})
    permit.errors["roles.create"] = already_exists()

    setup.ensure_policy(permit.as_sdk())

    assert "resources.create" not in permit.call_names()
    assert "resource_actions.create" not in permit.call_names()
    assert permit.calls_named("roles.assign_permissions") == [("admin", ["animals:list"])]
    assert "roles.remove_permissions" not in permit.call_names()
    assert "roles.update" not in permit.call_names()


def test_ensure_policy_adds_the_list_action_to_an_existing_resource_without_it(
    permit: FakePermit,
) -> None:
    permit.results["resources.get"] = SimpleNamespace(actions={"read": object()})

    setup.ensure_policy(permit.as_sdk())

    assert permit.calls_named("resource_actions.create") == [
        ("animals", {"key": "list", "name": "List"})
    ]


def test_seed_users_creates_the_demo_users_once_with_their_animals_and_roles(
    permit: FakePermit, hasura: FakeHasura
) -> None:
    hasher = PasswordHasher()

    setup.seed_users(permit.as_sdk(), hasura.as_client(), hasher)
    permit.errors["users.assign_role"] = already_exists()
    setup.seed_users(permit.as_sdk(), hasura.as_client(), hasher)

    assert hasura.list_animals() == [
        {"email": "admin@example.com", "animal": "owl"},
        {"email": "member@example.com", "animal": "cat"},
    ]
    for user in hasura.users.values():
        assert hasher.verify(user["password"], setup.DEMO_PASSWORD)
    assert [args[0] for args in permit.calls_named("users.assign_role")][:2] == [
        {"user": "admin@example.com", "role": "admin", "tenant": "default"},
        {"user": "member@example.com", "role": "member", "tenant": "default"},
    ]
    assert len(permit.calls_named("users.sync")) == 4


def test_wait_for_pdp_returns_once_the_admin_is_allowed(permit: FakePermit) -> None:
    answers = iter([False, True])
    permit.decide = lambda _user, _action, _resource: next(answers)

    setup.wait_for_pdp(permit.as_sdk(), give_up_after=5, interval=0)

    assert permit.checks == [("admin@example.com", "list", "animals")] * 2


def test_wait_for_pdp_says_what_it_waited_for_when_it_gives_up(permit: FakePermit) -> None:
    permit.decide = lambda _user, _action, _resource: False

    with pytest.raises(TimeoutError, match=re.escape("still denies admin@example.com list")):
        setup.wait_for_pdp(permit.as_sdk(), give_up_after=0, interval=0)


def test_main_exits_1_with_the_reason_when_setup_fails(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    def fail(_settings: Settings) -> None:
        raise TimeoutError("the PDP never answered")

    monkeypatch.setattr(setup, "run_setup", fail)
    monkeypatch.setenv("PERMIT_API_KEY", "k")
    monkeypatch.setenv("HASURA_ADMIN_SECRET", "s")
    monkeypatch.setenv("JWT_SECRET", "x" * 32)

    with pytest.raises(SystemExit) as exit_info:
        setup.main()

    assert exit_info.value.code == 1
    assert "Setup failed: the PDP never answered" in caplog.text


def test_settings_refuse_a_jwt_secret_hasura_would_refuse() -> None:
    with pytest.raises(ValueError, match="at least 32 characters"):
        Settings(
            _env_file=None,
            permit_api_key=SecretStr("k"),
            hasura_admin_secret=SecretStr("s"),
            jwt_secret=SecretStr("short"),
        )


def test_settings_need_the_permit_key_and_both_secrets(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in ("PERMIT_API_KEY", "HASURA_ADMIN_SECRET", "JWT_SECRET"):
        monkeypatch.delenv(name, raising=False)

    with pytest.raises(ValueError, match="permit_api_key") as error:
        Settings(_env_file=None)

    assert "hasura_admin_secret" in str(error.value)
    assert "jwt_secret" in str(error.value)
