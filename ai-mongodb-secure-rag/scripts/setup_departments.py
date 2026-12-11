"""Creates the department instances in Permit. Run: `uv run python -m scripts.setup_departments`.

`department:engineering`, `department:marketing` and `department:finance`, in the `default`
tenant, each with a `name` attribute.
"""

import asyncio
import logging

from permit import Permit
from permit.exceptions import PermitAlreadyExistsError

from app.authz import TENANT, create_permit
from app.config import get_settings
from app.documents import DEPARTMENTS
from scripts.setup_rebac import DEPARTMENT

logger = logging.getLogger(__name__)


async def setup_departments(permit: Permit) -> None:
    """Creates each department instance, or updates its `name`."""
    for key, name in DEPARTMENTS.items():
        attributes = {"name": name}
        try:
            # Permit write: a department instance.
            await permit.api.resource_instances.create(
                {"key": key, "resource": DEPARTMENT, "tenant": TENANT, "attributes": attributes}
            )
            logger.info("Created %s:%s", DEPARTMENT, key)
        except PermitAlreadyExistsError:
            await permit.api.resource_instances.update(
                f"{DEPARTMENT}:{key}", {"attributes": attributes}
            )
            logger.info("Updated %s:%s", DEPARTMENT, key)


async def main() -> None:
    """Runs `setup_departments` against the environment of `PERMIT_API_KEY`."""
    await setup_departments(create_permit(get_settings()))


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    asyncio.run(main())
