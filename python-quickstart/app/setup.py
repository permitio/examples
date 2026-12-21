"""Sets the example up in your Permit environment and the database. Run: `python -m app.setup`.

1. Applies the policy in `terraform/main.tf` with Terraform.
2. Creates the database tables (Alembic).
3. Creates the demo users, one per role, and a demo design with a comment, here and in Permit.
4. Removes the designs and comments from Permit that the database no longer has (after the
   database was reset, say), so the next new design can't collide with an old one.
5. Waits until the PDP answers the demo checks as the policy says.

Every step can run again: Terraform keeps its state, the database rows are created only when
missing, and the Permit writes are upserts.
"""

import asyncio
import logging
import os
import subprocess
import time
from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from alembic import command
from alembic.config import Config
from permit import Permit
from permit.exceptions import PermitAlreadyExistsError, PermitNotFoundError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.authz import TENANT, comment_resource, create_permit, design_resource
from app.config import Settings, get_settings
from app.database import create_engine, create_sessionmaker
from app.models import Comment, Design, User
from app.security import hash_password

logger = logging.getLogger("app.setup")

EXAMPLE_DIR = Path(__file__).resolve().parent.parent
TERRAFORM_DIR = EXAMPLE_DIR / "terraform"

# The demo users' shared password. Only for this local example.
DEMO_PASSWORD = "permit-demo"  # noqa: S105


@dataclass(frozen=True)
class DemoUser:
    """A demo user and the role setup gives them in Permit."""

    email: str
    name: str
    role: str


READER = DemoUser("reader@example.com", "Riley Reader", "reader")
CREATOR = DemoUser("creator@example.com", "Casey Creator", "creator")
MANAGER = DemoUser("manager@example.com", "Morgan Manager", "manager")
DEMO_USERS = (READER, CREATOR, MANAGER)

DEMO_DESIGN_TITLE = "Landing page"
DEMO_DESIGN_DESCRIPTION = "The first draft of the landing page"
DEMO_COMMENT = "Could the header be a little darker?"


@dataclass(frozen=True)
class Expectation:
    """A check the PDP must answer as `allowed` once it has the policy and the demo data."""

    user: str
    action: str
    resource: str | dict[str, Any]
    allowed: bool


def demo_expectations(design: Design, comment: Comment) -> list[Expectation]:
    """The checks that show RBAC, ABAC and ReBAC work, on the demo design and its comment."""
    design_res = design_resource(design)
    comment_res = comment_resource(comment)
    return [
        Expectation(READER.email, "create", "design", allowed=False),
        Expectation(CREATOR.email, "create", "design", allowed=True),
        Expectation(CREATOR.email, "edit", design_res, allowed=True),
        Expectation(READER.email, "edit", design_res, allowed=False),
        Expectation(MANAGER.email, "delete", design_res, allowed=True),
        Expectation(READER.email, "delete", comment_res, allowed=True),
        Expectation(CREATOR.email, "delete", comment_res, allowed=True),
        Expectation(CREATOR.email, "edit", comment_res, allowed=False),
        Expectation(MANAGER.email, "edit", comment_res, allowed=True),
    ]


def terraform_commands(state_path: Path) -> list[list[str]]:
    """The Terraform commands that apply `main.tf`, keeping the state at `state_path`."""
    chdir = f"-chdir={TERRAFORM_DIR}"
    return [
        [
            "terraform",
            chdir,
            "init",
            "-input=false",
            "-lockfile=readonly",
            "-reconfigure",
            f"-backend-config=path={state_path}",
        ],
        ["terraform", chdir, "apply", "-input=false", "-auto-approve"],
    ]


def terraform_env(settings: Settings, base: Mapping[str, str]) -> dict[str, str]:
    """`base` plus the variables `main.tf` reads. The key goes in the environment, not argv."""
    return {
        **base,
        "TF_IN_AUTOMATION": "1",
        "TF_VAR_permit_api_key": settings.permit_api_key.get_secret_value(),
        "TF_VAR_permit_api_url": settings.permit_api_url,
    }


def apply_policy(
    settings: Settings,
    state_path: Path,
    run: Callable[..., object] = subprocess.run,
) -> None:
    """Runs `terraform init` and `terraform apply`. Raises if either fails."""
    env = terraform_env(settings, os.environ)
    for args in terraform_commands(state_path):
        run(args, check=True, env=env)


async def schema_exists(permit: Permit) -> bool:
    """Tells whether the environment already has the `design` resource."""
    # Permit read: the resource type, to tell whether the schema is there.
    try:
        await permit.api.resources.get("design")
    except PermitNotFoundError:
        return False
    return True


def migrate_database() -> None:
    """Creates or upgrades the tables with Alembic, leaving setup's own logging as it is."""
    config = Config(str(EXAMPLE_DIR / "alembic.ini"), attributes={"configure_logging": False})
    command.upgrade(config, "head")


async def _get_or_add_user(session: AsyncSession, demo: DemoUser) -> None:
    if await session.get(User, demo.email) is None:
        password_hash = hash_password(DEMO_PASSWORD)
        session.add(User(email=demo.email, name=demo.name, password_hash=password_hash))


async def seed_database(session: AsyncSession) -> tuple[Design, Comment]:
    """Creates the demo users, design and comment where missing. Returns the design and comment."""
    for demo in DEMO_USERS:
        await _get_or_add_user(session, demo)
    await session.flush()

    design = await session.scalar(
        select(Design).where(
            Design.title == DEMO_DESIGN_TITLE, Design.creator_email == CREATOR.email
        )
    )
    if design is None:
        design = Design(
            title=DEMO_DESIGN_TITLE,
            description=DEMO_DESIGN_DESCRIPTION,
            creator_email=CREATOR.email,
        )
        session.add(design)
        await session.flush()

    comment = await session.scalar(
        select(Comment).where(
            Comment.design_id == design.id,
            Comment.author_email == READER.email,
            Comment.content == DEMO_COMMENT,
        )
    )
    if comment is None:
        comment = Comment(content=DEMO_COMMENT, design_id=design.id, author_email=READER.email)
        session.add(comment)
        await session.flush()

    await session.commit()
    return design, comment


async def _ignore_existing(write: Awaitable[object]) -> None:
    try:
        await write
    except PermitAlreadyExistsError:
        return


async def seed_permit(permit: Permit, design: Design, comment: Comment) -> None:
    """Writes the demo users with their roles, the design, its owner and the comment to Permit."""
    # Permit write: each demo user, then their role in the default tenant.
    for demo in DEMO_USERS:
        await permit.api.users.sync(
            {"key": demo.email, "email": demo.email, "first_name": demo.name}
        )
        await _ignore_existing(
            permit.api.users.assign_role({"user": demo.email, "role": demo.role, "tenant": TENANT})
        )

    # Permit write: the same facts the app writes when a design or a comment is created.
    await _upsert_instance(permit, "design", str(design.id), {"creator": design.creator_email})
    await _ignore_existing(
        permit.api.role_assignments.assign(
            {
                "user": design.creator_email,
                "role": "owner",
                "resource_instance": f"design:{design.id}",
                "tenant": TENANT,
            }
        )
    )
    await _upsert_instance(permit, "comment", str(comment.id), {"author": comment.author_email})
    await _ignore_existing(
        permit.api.relationship_tuples.create(
            {
                "subject": f"design:{design.id}",
                "relation": "parent",
                "object": f"comment:{comment.id}",
                "tenant": TENANT,
            }
        )
    )


async def _upsert_instance(
    permit: Permit, resource: str, key: str, attributes: dict[str, str]
) -> None:
    try:
        await permit.api.resource_instances.create(
            {"resource": resource, "key": key, "tenant": TENANT, "attributes": attributes}
        )
    except PermitAlreadyExistsError:
        await permit.api.resource_instances.update(f"{resource}:{key}", {"attributes": attributes})


async def _instance_keys(permit: Permit, resource: str) -> set[str]:
    keys: set[str] = set()
    page = 1
    while True:
        # Permit read: one page of the resource's instances.
        instances = await permit.api.resource_instances.list(
            page=page, per_page=100, tenant_key=TENANT, resource_key=resource
        )
        keys.update(instance.key for instance in instances)
        if len(instances) < 100:
            return keys
        page += 1


async def remove_stale_instances(permit: Permit, session: AsyncSession) -> list[str]:
    """Deletes the designs and comments in Permit that the database doesn't have. Returns them."""
    in_database = {
        "design": {str(design_id) for design_id in await session.scalars(select(Design.id))},
        "comment": {str(comment_id) for comment_id in await session.scalars(select(Comment.id))},
    }
    removed: list[str] = []
    for resource, keys in in_database.items():
        for key in sorted(await _instance_keys(permit, resource) - keys):
            # Permit write: an instance left from an earlier database.
            await permit.api.resource_instances.delete(f"{resource}:{key}")
            removed.append(f"{resource}:{key}")
    return removed


async def wait_for_pdp(
    permit: Permit,
    expectations: list[Expectation],
    give_up_after: float = 60.0,
    interval: float = 2.0,
) -> None:
    """Checks until the PDP answers every expectation, or raises after `give_up_after` seconds."""
    deadline = time.monotonic() + give_up_after
    while True:
        wrong: list[Expectation] = []
        for expected in expectations:
            # Permit check: the demo checks, until the PDP has the policy and the facts.
            allowed = await permit.check(expected.user, expected.action, expected.resource)
            if allowed != expected.allowed:
                wrong.append(expected)
        if not wrong:
            return
        if time.monotonic() >= deadline:
            first = wrong[0]
            raise TimeoutError(
                f"After {give_up_after:.0f}s the PDP still answers {len(wrong)} check(s) against "
                f"the policy, e.g. {first.user} {first.action} {first.resource}: expected "
                f"{'allow' if first.allowed else 'deny'}. Is the PDP connected to the same "
                "environment as PERMIT_API_KEY?"
            )
        await asyncio.sleep(interval)


async def run_setup(settings: Settings, state_path: Path, *, skip_terraform: bool = False) -> None:
    """Runs every setup step against the environment of `settings.permit_api_key`.

    `skip_terraform` leaves out step 1, for CI's browser test, whose mock PDP holds the policy.
    """
    permit = create_permit(settings)

    has_state = await asyncio.to_thread(state_path.exists)
    if skip_terraform:
        logger.warning("SETUP_SKIP_TERRAFORM=1: not applying terraform/main.tf")
    elif not has_state and await schema_exists(permit):
        logger.warning(
            "The policy is already in this environment, but there is no Terraform state at %s. "
            "Skipping Terraform. To apply main.tf again, use a fresh environment.",
            state_path,
        )
    else:
        logger.info("Applying terraform/main.tf")
        await asyncio.to_thread(apply_policy, settings, state_path)

    logger.info("Migrating the database")
    await asyncio.to_thread(migrate_database)

    engine = create_engine(settings.database_url)
    try:
        async with create_sessionmaker(engine)() as session:
            logger.info("Seeding the demo users, design and comment")
            design, comment = await seed_database(session)
            await seed_permit(permit, design, comment)
            removed = await remove_stale_instances(permit, session)
            if removed:
                logger.info("Removed from Permit, not in the database: %s", ", ".join(removed))
    finally:
        await engine.dispose()

    logger.info("Waiting for the PDP to answer as the policy says")
    await wait_for_pdp(permit, demo_expectations(design, comment))
    users = ", ".join(f"{demo.email} ({demo.role})" for demo in DEMO_USERS)
    logger.info("Setup done. Demo users (password in README.md): %s", users)


def main() -> None:
    """Entry point of `python -m app.setup`."""
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    state_path = Path(
        os.environ.get("TERRAFORM_STATE_PATH", str(TERRAFORM_DIR / "terraform.tfstate"))
    ).resolve()
    skip_terraform = os.environ.get("SETUP_SKIP_TERRAFORM") == "1"
    try:
        asyncio.run(run_setup(get_settings(), state_path, skip_terraform=skip_terraform))
    except Exception as error:
        logger.error("Setup failed: %s", error)
        raise SystemExit(1) from error


if __name__ == "__main__":
    main()
