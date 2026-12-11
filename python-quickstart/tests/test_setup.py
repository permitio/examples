import logging
import re
import subprocess
from pathlib import Path
from typing import Any

import pytest
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from pydantic import SecretStr
from sqlalchemy import create_engine, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app import setup
from app.config import Settings, get_settings
from app.models import Base, Comment, Design, User
from tests.conftest import FakePermit, already_exists, not_found


class _Instance:
    def __init__(self, key: str) -> None:
        self.key = key


async def _count(session: AsyncSession, model: type[Any]) -> int:
    return await session.scalar(select(func.count()).select_from(model)) or 0


def test_terraform_runs_init_then_apply_with_the_state_path_and_the_locked_providers(
    settings: Settings,
) -> None:
    runs: list[tuple[list[str], dict[str, Any]]] = []

    setup.apply_policy(
        settings, Path("/state/terraform.tfstate"), run=lambda a, **k: runs.append((a, k))
    )

    (init, init_kwargs), (apply, _apply_kwargs) = runs
    assert init[2] == "init"
    assert "-lockfile=readonly" in init
    assert "-backend-config=path=/state/terraform.tfstate" in init
    assert apply[2:] == ["apply", "-input=false", "-auto-approve"]
    assert init_kwargs["check"] is True
    assert init_kwargs["env"]["TF_VAR_permit_api_key"] == "test-api-key"
    assert init_kwargs["env"]["TF_VAR_permit_api_url"] == "https://api.permit.io"
    every_arg = [arg for args, _kwargs in runs for arg in args]
    assert not any("test-api-key" in arg for arg in every_arg)


def test_a_failing_terraform_command_stops_the_setup(settings: Settings) -> None:
    def fail(args: list[str], **_kwargs: Any) -> None:
        raise subprocess.CalledProcessError(1, args)

    with pytest.raises(subprocess.CalledProcessError):
        setup.apply_policy(settings, Path("state"), run=fail)


async def test_schema_exists_tells_whether_the_design_resource_is_there(
    permit: FakePermit,
) -> None:
    assert await setup.schema_exists(permit.as_sdk())

    permit.errors["resources.get"] = not_found()
    assert not await setup.schema_exists(permit.as_sdk())


async def test_seed_database_creates_the_demo_data_once(session: AsyncSession) -> None:
    design, comment = await setup.seed_database(session)
    again_design, again_comment = await setup.seed_database(session)

    assert (again_design.id, again_comment.id) == (design.id, comment.id)
    assert await _count(session, User) == 3
    assert await _count(session, Design) == 1
    assert await _count(session, Comment) == 1
    assert design.creator_email == setup.CREATOR.email
    assert comment.author_email == setup.READER.email


async def test_seed_permit_writes_users_roles_and_the_demo_facts(
    permit: FakePermit, session: AsyncSession
) -> None:
    design, comment = await setup.seed_database(session)

    await setup.seed_permit(permit.as_sdk(), design, comment)

    assert [user["key"] for user in permit.payloads("users.sync")] == [
        "reader@example.com",
        "creator@example.com",
        "manager@example.com",
    ]
    assert [(a["user"], a["role"]) for a in permit.payloads("users.assign_role")] == [
        ("reader@example.com", "reader"),
        ("creator@example.com", "creator"),
        ("manager@example.com", "manager"),
    ]
    assert permit.payloads("resource_instances.create") == [
        {
            "resource": "design",
            "key": str(design.id),
            "tenant": "default",
            "attributes": {"creator": "creator@example.com"},
        },
        {
            "resource": "comment",
            "key": str(comment.id),
            "tenant": "default",
            "attributes": {"author": "reader@example.com"},
        },
    ]
    assert permit.payloads("role_assignments.assign") == [
        {
            "user": "creator@example.com",
            "role": "owner",
            "resource_instance": f"design:{design.id}",
            "tenant": "default",
        }
    ]
    assert permit.payloads("relationship_tuples.create") == [
        {
            "subject": f"design:{design.id}",
            "relation": "parent",
            "object": f"comment:{comment.id}",
            "tenant": "default",
        }
    ]


async def test_seed_permit_runs_again_over_what_is_already_there(
    permit: FakePermit, session: AsyncSession
) -> None:
    design, comment = await setup.seed_database(session)
    for call in (
        "users.assign_role",
        "role_assignments.assign",
        "relationship_tuples.create",
        "resource_instances.create",
    ):
        permit.errors[call] = already_exists()

    await setup.seed_permit(permit.as_sdk(), design, comment)

    assert permit.calls_named("resource_instances.update") == [
        (f"design:{design.id}", {"attributes": {"creator": "creator@example.com"}}),
        (f"comment:{comment.id}", {"attributes": {"author": "reader@example.com"}}),
    ]


async def test_remove_stale_instances_deletes_what_the_database_lacks_across_pages(
    permit: FakePermit, session: AsyncSession
) -> None:
    design, comment = await setup.seed_database(session)
    first_page = [_Instance(str(n)) for n in range(1000, 1100)]

    def instances(**kwargs: Any) -> list[_Instance]:
        if kwargs["resource_key"] == "design":
            return {1: first_page, 2: [_Instance(str(design.id))]}[kwargs["page"]]
        return [_Instance(str(comment.id)), _Instance("77")]

    permit.results["resource_instances.list"] = instances

    removed = await setup.remove_stale_instances(permit.as_sdk(), session)

    assert len(removed) == 101
    assert "comment:77" in removed
    assert f"design:{design.id}" not in removed
    assert permit.payloads("resource_instances.delete") == removed


async def test_wait_for_pdp_returns_once_every_answer_matches(permit: FakePermit) -> None:
    answers = iter([False, True])
    permit.decide = lambda _user, _action, _resource: next(answers)
    expectations = [setup.Expectation("a@example.com", "read", "design", allowed=True)]

    await setup.wait_for_pdp(permit.as_sdk(), expectations, give_up_after=5, interval=0)

    assert len(permit.checks) == 2


async def test_wait_for_pdp_names_a_wrong_answer_when_it_gives_up(permit: FakePermit) -> None:
    permit.decide = lambda _user, _action, _resource: True
    expectations = [setup.Expectation("reader@example.com", "create", "design", allowed=False)]

    with pytest.raises(
        TimeoutError, match=re.escape("reader@example.com create design: expected deny")
    ):
        await setup.wait_for_pdp(permit.as_sdk(), expectations, give_up_after=0, interval=0)


async def test_demo_expectations_cover_an_allow_and_a_deny_of_each_role(
    session: AsyncSession,
) -> None:
    design, comment = await setup.seed_database(session)

    expectations = setup.demo_expectations(design, comment)

    for user in setup.DEMO_USERS:
        answers = {e.allowed for e in expectations if e.user == user.email}
        assert answers == {True, False} or user is setup.MANAGER


def test_the_migration_creates_the_tables_the_models_describe(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    database = tmp_path / "migrated.db"
    monkeypatch.setenv("DATABASE_URL", f"sqlite+aiosqlite:///{database}")
    monkeypatch.setenv("PERMIT_API_KEY", "test-api-key")
    get_settings.cache_clear()
    try:
        setup.migrate_database()
    finally:
        get_settings.cache_clear()

    engine = create_engine(f"sqlite:///{database}")
    with engine.connect() as connection:
        differences = compare_metadata(MigrationContext.configure(connection), Base.metadata)
    engine.dispose()
    assert differences == []


def test_the_migration_leaves_setups_logging_as_it_is(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("DATABASE_URL", f"sqlite+aiosqlite:///{tmp_path / 'migrated.db'}")
    monkeypatch.setenv("PERMIT_API_KEY", "test-api-key")
    root = logging.getLogger()
    level = root.level
    monkeypatch.setattr(root, "handlers", list(root.handlers))
    root.setLevel(logging.INFO)
    get_settings.cache_clear()
    try:
        setup.migrate_database()
        assert setup.logger.isEnabledFor(logging.INFO)
    finally:
        get_settings.cache_clear()
        root.setLevel(level)


def test_settings_need_a_permit_api_key(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("PERMIT_API_KEY", raising=False)

    with pytest.raises(ValueError, match="permit_api_key"):
        Settings(_env_file=None)

    assert Settings(_env_file=None, permit_api_key=SecretStr("k")).token_secret.get_secret_value()


def test_an_empty_token_secret_gets_a_random_one_and_a_short_one_is_refused() -> None:
    empty = Settings(_env_file=None, permit_api_key=SecretStr("k"), token_secret=SecretStr(""))

    assert len(empty.token_secret.get_secret_value()) >= 32
    with pytest.raises(ValueError, match="at least 32 characters"):
        Settings(_env_file=None, permit_api_key=SecretStr("k"), token_secret=SecretStr("short"))
