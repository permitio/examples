"""Creates the demo users and their memberships. Run: `uv run python -m scripts.setup_users`."""

import asyncio
import logging
from dataclasses import dataclass

from permit import Permit
from permit.exceptions import PermitAlreadyExistsError

from app.authz import TENANT, create_permit
from app.config import get_settings
from scripts.setup_rebac import DEPARTMENT, MEMBER

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class DemoUser:
    """A demo user and the department they are a `member` of."""

    key: str
    name: str
    department: str

    @property
    def email(self) -> str:
        """The user's demo address, e.g. `alice@example.com`."""
        return f"{self.name.lower()}@example.com"


USERS = (
    DemoUser("user_engineering_1", "Alice", "engineering"),
    DemoUser("user_engineering_2", "Bob", "engineering"),
    DemoUser("user_marketing_1", "Carol", "marketing"),
    DemoUser("user_finance_1", "Dave", "finance"),
)


async def setup_users(permit: Permit) -> None:
    """Creates or updates each user, and assigns them `member` on their department."""
    for user in USERS:
        # Permit write: the user, and their `member` role on their department.
        await permit.api.users.sync({"key": user.key, "email": user.email, "first_name": user.name})
        try:
            await permit.api.role_assignments.assign(
                {
                    "user": user.key,
                    "role": MEMBER,
                    "resource_instance": f"{DEPARTMENT}:{user.department}",
                    "tenant": TENANT,
                }
            )
            logger.info("Assigned %s as %s of %s", user.key, MEMBER, user.department)
        except PermitAlreadyExistsError:
            logger.info("%s is already a %s of %s", user.key, MEMBER, user.department)


async def main() -> None:
    """Runs `setup_users` against the environment of `PERMIT_API_KEY`."""
    await setup_users(create_permit(get_settings()))


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    asyncio.run(main())
