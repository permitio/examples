"""Sets the example up in your Permit environment and in Hasura. Run: `python setup_example.py`.

1. Creates the policy: the `animals` resource with a `list` action, the `admin` role, which may
   list animals, and the `member` role that sign-up gives, which may not.
2. Creates the demo users in Hasura (with a password and an animal) and in Permit (with a role).
3. Waits until the PDP lets the demo admin list animals.

Every step can run again: it creates only what is missing and never takes a permission away, so
a permission you grant `member` in the policy editor stays.
"""

import logging
import time
from collections.abc import Callable
from dataclasses import dataclass

from argon2 import PasswordHasher
from permit import PermitAlreadyExistsError, PermitNotFoundError
from permit.sync import Permit

from app import TENANT, create_permit
from config import Settings
from hasura import HasuraClient

logger = logging.getLogger("setup")

RESOURCE = "animals"
ACTION = "list"
PERMISSION = f"{RESOURCE}:{ACTION}"

# The demo users' shared password. Only for this local example.
DEMO_PASSWORD = "permit-demo"  # noqa: S105


@dataclass(frozen=True)
class DemoUser:
    """A demo user, their animal, and the role setup gives them in Permit."""

    email: str
    animal: str
    role: str


ADMIN = DemoUser("admin@example.com", "owl", "admin")
MEMBER = DemoUser("member@example.com", "cat", "member")
DEMO_USERS = (ADMIN, MEMBER)


def _ignore_existing(write: Callable[[], object]) -> None:
    try:
        write()
    except PermitAlreadyExistsError:
        return


def ensure_policy(permit: Permit) -> None:
    """Creates the resource, its action and the two roles where missing."""
    try:
        resource = permit.api.resources.get(RESOURCE)
    except PermitNotFoundError:
        permit.api.resources.create(
            {"key": RESOURCE, "name": "Animals", "actions": {ACTION: {"name": "List"}}}
        )
    else:
        if ACTION not in (resource.actions or {}):
            permit.api.resource_actions.create(RESOURCE, {"key": ACTION, "name": "List"})

    _ignore_existing(
        lambda: permit.api.roles.create({"key": "admin", "name": "Admin", "permissions": []})
    )
    permit.api.roles.assign_permissions("admin", [PERMISSION])
    _ignore_existing(
        lambda: permit.api.roles.create({"key": "member", "name": "Member", "permissions": []})
    )


def seed_users(permit: Permit, client: HasuraClient, hasher: PasswordHasher) -> None:
    """Creates each demo user in Hasura where missing, and in Permit with their role."""
    for demo in DEMO_USERS:
        if client.find_user_by_email(demo.email) is None:
            client.create_user(demo.email, hasher.hash(DEMO_PASSWORD), demo.animal)
        permit.api.users.sync({"key": demo.email, "email": demo.email})
        _ignore_existing(
            lambda demo=demo: permit.api.users.assign_role(
                {"user": demo.email, "role": demo.role, "tenant": TENANT}
            )
        )


def wait_for_pdp(permit: Permit, give_up_after: float = 60.0, interval: float = 2.0) -> None:
    """Checks until the PDP lets the demo admin list animals, or raises after `give_up_after`."""
    deadline = time.monotonic() + give_up_after
    while not permit.check(ADMIN.email, ACTION, RESOURCE):
        if time.monotonic() >= deadline:
            msg = (
                f"After {give_up_after:.0f}s the PDP still denies {ADMIN.email} "
                f"{ACTION} {RESOURCE}. Is the PDP connected to the same environment as "
                "PERMIT_API_KEY?"
            )
            raise TimeoutError(msg)
        time.sleep(interval)


def run_setup(settings: Settings) -> None:
    """Runs every setup step against the environment of `settings.permit_api_key`."""
    permit = create_permit(settings)
    client = HasuraClient.connect(
        settings.hasura_graphql_url, settings.hasura_admin_secret.get_secret_value()
    )
    logger.info("Creating the policy")
    ensure_policy(permit)
    logger.info("Creating the demo users")
    seed_users(permit, client, PasswordHasher())
    logger.info("Waiting for the PDP to let %s list animals", ADMIN.email)
    wait_for_pdp(permit)
    users = ", ".join(f"{demo.email} ({demo.role})" for demo in DEMO_USERS)
    logger.info("Setup done. Demo users, password %r: %s", DEMO_PASSWORD, users)


def main() -> None:
    """Entry point of `python setup_example.py`."""
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    # httpx logs every request to Hasura at INFO.
    logging.getLogger("httpx").setLevel(logging.WARNING)
    try:
        run_setup(Settings())
    except Exception as error:
        logger.error("Setup failed: %s", error)
        raise SystemExit(1) from error


if __name__ == "__main__":
    main()
