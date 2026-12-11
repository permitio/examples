"""Creates the ReBAC model in Permit. Run: `uv run python -m scripts.setup_rebac`.

- Resources `department` (action `view`) and `document` (action `read`).
- The relation `parent` from `department` to `document`.
- The roles `department#member` (grants `view`) and `document#reader` (grants `read`).
- The role derivation: a `member` of a department is a `reader` of every document that
  department is `parent` of.
"""

import asyncio
import logging
from typing import Any

from permit import Permit
from permit.exceptions import PermitAlreadyExistsError

from app.authz import DOCUMENT, READ, create_permit
from app.config import get_settings

logger = logging.getLogger(__name__)

DEPARTMENT = "department"
VIEW = "view"
PARENT = "parent"
MEMBER = "member"
READER = "reader"

RESOURCES: dict[str, dict[str, Any]] = {
    DEPARTMENT: {"name": "Department", "actions": {VIEW: {"description": "View the department"}}},
    DOCUMENT: {"name": "Document", "actions": {READ: {"description": "Read the document"}}},
}
ROLES: dict[str, dict[str, Any]] = {
    DEPARTMENT: {"key": MEMBER, "name": "Member", "permissions": [VIEW]},
    DOCUMENT: {
        "key": READER,
        "name": "Reader",
        "permissions": [READ],
        "granted_to": {
            "users_with_role": [
                {"role": MEMBER, "on_resource": DEPARTMENT, "linked_by_relation": PARENT}
            ]
        },
    },
}


async def setup_rebac(permit: Permit) -> None:
    """Creates the resources, the relation, the roles and the derivation, or updates them."""
    for key, resource in RESOURCES.items():
        try:
            # Permit write: the resource types, their relation and roles (the policy).
            await permit.api.resources.create({"key": key, **resource})
            logger.info("Created resource %s", key)
        except PermitAlreadyExistsError:
            await permit.api.resources.update(key, resource)
            logger.info("Updated resource %s", key)

    try:
        await permit.api.resource_relations.create(
            DOCUMENT, {"key": PARENT, "name": "Parent", "subject_resource": DEPARTMENT}
        )
        logger.info("Created relation %s", PARENT)
    except PermitAlreadyExistsError:
        logger.info("Relation %s exists", PARENT)

    for resource_key, role in ROLES.items():
        role_key = role["key"]
        try:
            await permit.api.resource_roles.create(resource_key, role)
            logger.info("Created role %s#%s", resource_key, role_key)
        except PermitAlreadyExistsError:
            changes = {name: value for name, value in role.items() if name != "key"}
            await permit.api.resource_roles.update(resource_key, role_key, changes)
            logger.info("Updated role %s#%s", resource_key, role_key)


async def main() -> None:
    """Runs `setup_rebac` against the environment of `PERMIT_API_KEY`."""
    await setup_rebac(create_permit(get_settings()))


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    asyncio.run(main())
