"""Writes the demo's policy and data to the Permit environment of PERMIT_API_KEY. Safe to re-run.

It creates or updates:

- the `restaurants` resource, with the `parent` and `child-can-view` roles;
- three Permit Elements: "Restaurant requests" (user management, for access requests), "Dish
  approval" (operation approval, which adds the `_Reviewer_` and `_Approved_` roles) and "Dish
  requests" (approval management);
- a resource instance per restaurant, a user per family member, and their roles: parents are
  `parent` and `_Reviewer_` everywhere, children are `child-can-view` on the restaurants allowed
  for children.

Then it waits until the PDP answers as the policy says. Run: `python -m scripts.setup_permit`.
"""

import asyncio
import logging
import time
from dataclasses import dataclass
from typing import Any

import httpx

from app.catalog import (
    ACCESS_ELEMENT,
    APPROVAL_MANAGEMENT_ELEMENT,
    CHILD_ROLE,
    FAMILY,
    OPERATION_APPROVAL_ELEMENT,
    PARENT_ROLE,
    RESOURCE,
    RESTAURANTS,
    REVIEWER_ROLE,
)
from app.config import Settings, get_settings
from app.permit_api import Scope, fetch_scope

logger = logging.getLogger("setup")

PDP_WAIT_SECONDS = 120
COLORS = {
    "primaryColor": "#067A6F",
    "backgroundColor": "#FFFFFF",
    "darkPrimaryColor": "#0AC5B3",
    "darkBackgroundColor": "#282826",
    "isDarkMode": 0,
}


@dataclass(frozen=True)
class Upsert:
    """Create with POST at `create_path`; if it exists already, PATCH `update_path` instead."""

    create_path: str
    update_path: str
    body: dict[str, Any]
    update_body: dict[str, Any]


def resource_upsert(schema: str) -> Upsert:
    """The `restaurants` resource.

    The four approval actions are the ones Permit's operation approval element adds; listing them
    here keeps an update from dropping them.
    """
    actions = ["create", "read", "update", "delete", "operate", "review", "approve", "deny"]
    body = {
        "name": "Restaurants",
        "actions": {action: {} for action in actions},
        "attributes": {
            "name": {"type": "string"},
            "allowed_for_children": {"type": "bool"},
        },
    }
    return Upsert(
        f"{schema}/resources", f"{schema}/resources/{RESOURCE}", {"key": RESOURCE, **body}, body
    )


def role_upserts(schema: str) -> list[Upsert]:
    """The resource roles: parents may do anything, children only read."""
    roles = {
        PARENT_ROLE: ("Parent", ["create", "read", "update", "delete"]),
        CHILD_ROLE: ("Child can view", ["read"]),
    }
    path = f"{schema}/resources/{RESOURCE}/roles"
    return [
        Upsert(
            path,
            f"{path}/{key}",
            {"key": key, "name": name, "permissions": permissions},
            {"name": name, "permissions": permissions},
        )
        for key, (name, permissions) in roles.items()
    ]


def element_configs() -> dict[str, dict[str, Any]]:
    """The three Elements, by key."""
    return {
        ACCESS_ELEMENT: {
            "name": "Restaurant requests",
            "elements_type": "user_management",
            "settings": {
                **COLORS,
                "title": "Restaurant requests",
                "configureType": "REBAC",
                "resourceTypeSelected": RESOURCE,
                "multiRoleSupport": "single",
                "isShowTitle": 1,
                "isShowReason": 1,
                "isShowUserEmail": 0,
                "isShowUserFullName": 1,
                "emailNotifications": 0,
                "webhookNotification": 0,
            },
            "email_notifications": False,
            # Parents manage the requests; children can be given `child-can-view`.
            "roles_to_levels": {"LEVEL_1": [PARENT_ROLE], "LEVEL_4": [CHILD_ROLE]},
        },
        OPERATION_APPROVAL_ELEMENT: {
            "name": "Dish approval",
            "elements_type": "operation_approval",
            "settings": {
                **COLORS,
                "title": "Approval Required",
                "resource": RESOURCE,
                "messageText": "Ordering this dish needs a parent to approve it",
                "actionButtonText": "Request Approval",
                "isRequireJustification": 1,
                "emailNotifications": 0,
                "webhookNotification": 0,
            },
            "email_notifications": False,
            "roles_to_levels": {},
        },
        APPROVAL_MANAGEMENT_ELEMENT: {
            "name": "Dish requests",
            "elements_type": "approval_management",
            "settings": {
                **COLORS,
                "title": "Dish requests",
                "isShowDate": 1,
                "isShowReason": 1,
                "isShowUserEmail": 0,
                "secondaryColor": "#E5484D",
                "darkSecondaryColor": "#E5484D",
            },
            "email_notifications": False,
            "roles_to_levels": {},
        },
    }


def element_upserts(elements: str) -> list[Upsert]:
    """The Elements, in the order Permit needs: the operation approval element adds the roles."""
    return [
        Upsert(f"{elements}/config", f"{elements}/config/{key}", {"key": key, **config}, config)
        for key, config in element_configs().items()
    ]


def instance_upserts(facts: str, tenant: str) -> list[Upsert]:
    """A resource instance per restaurant, with its name and whether children may go there."""
    upserts = []
    for restaurant in RESTAURANTS:
        attributes = {
            "name": restaurant.name,
            "allowed_for_children": restaurant.allowed_for_children,
        }
        upserts.append(
            Upsert(
                f"{facts}/resource_instances",
                f"{facts}/resource_instances/{RESOURCE}:{restaurant.key}",
                {
                    "key": restaurant.key,
                    "resource": RESOURCE,
                    "tenant": tenant,
                    "attributes": attributes,
                },
                {"attributes": attributes},
            )
        )
    return upserts


def role_assignments(tenant: str) -> list[dict[str, str]]:
    """Parents are `parent` and `_Reviewer_` everywhere; children `child-can-view` where allowed."""
    assignments = []
    for member in FAMILY:
        for restaurant in RESTAURANTS:
            if member.role == "parent":
                roles = [PARENT_ROLE, REVIEWER_ROLE]
            elif restaurant.allowed_for_children:
                roles = [CHILD_ROLE]
            else:
                roles = []
            assignments += [
                {
                    "user": member.username,
                    "role": role,
                    "tenant": tenant,
                    "resource_instance": f"{RESOURCE}:{restaurant.key}",
                }
                for role in roles
            ]
    return assignments


def expected_decisions() -> list[tuple[str, str, str]]:
    """Decisions the PDP gives once it has the policy: (user, action, restaurant key).

    Only grants: a child may since have been given access to a restricted restaurant.
    """
    return [
        ("joe", "read", "fancy-french"),
        ("henry", "read", "pizza-palace"),
        ("rose", "read", "burger-bonanza"),
    ]


class PermitRest:
    """A small client for the Permit API calls the setup makes."""

    def __init__(self, client: httpx.AsyncClient) -> None:
        self._client = client

    async def send(self, method: str, path: str, body: object = None) -> httpx.Response:
        """Sends one call and fails with Permit's answer when it is not a success."""
        response = await self._client.request(method, path, json=body)
        if response.is_error and response.status_code != httpx.codes.CONFLICT:
            raise RuntimeError(f"{method} {path} answered {response.status_code}: {response.text}")
        return response

    async def upsert(self, upsert: Upsert) -> None:
        """Creates the object, or updates it when Permit says it exists."""
        response = await self.send("POST", upsert.create_path, upsert.body)
        if response.status_code == httpx.codes.CONFLICT:
            await self.send("PATCH", upsert.update_path, upsert.update_body)


async def write_policy(rest: PermitRest, scope: Scope, tenant: str) -> None:
    """Writes the resource, roles, Elements, instances, users and role assignments."""
    ids = f"{scope.project_id}/{scope.environment_id}"
    schema, facts, elements = f"/v2/schema/{ids}", f"/v2/facts/{ids}", f"/v2/elements/{ids}"
    await rest.upsert(resource_upsert(schema))
    for upsert in role_upserts(schema):
        await rest.upsert(upsert)
    for upsert in element_upserts(elements):
        await rest.upsert(upsert)
    for upsert in instance_upserts(facts, tenant):
        await rest.upsert(upsert)
    for member in FAMILY:
        await rest.send(
            "PUT",
            f"{facts}/users/{member.username}",
            {"key": member.username, "first_name": member.username.title()},
        )
    await rest.send("POST", f"{facts}/role_assignments/bulk", role_assignments(tenant))
    logger.info("Policy, Elements and demo data are in Permit")


async def wait_for_pdp(pdp: httpx.AsyncClient, tenant: str) -> None:
    """Waits until the PDP gives the expected decisions."""
    deadline = time.monotonic() + PDP_WAIT_SECONDS
    pending = expected_decisions()
    while True:
        still = []
        for user, action, key in pending:
            try:
                response = await pdp.post(
                    "/allowed",
                    json={
                        "user": {"key": user},
                        "action": action,
                        "resource": {"type": RESOURCE, "key": key, "tenant": tenant},
                    },
                )
                allowed = response.is_success and response.json().get("allow") is True
            except httpx.TransportError:
                allowed = False
            if not allowed:
                still.append((user, action, key))
        if not still:
            logger.info("The PDP has the policy")
            return
        if time.monotonic() > deadline:
            raise RuntimeError(f"The PDP still denies {still} after {PDP_WAIT_SECONDS}s")
        pending = still
        await asyncio.sleep(2)


async def run(settings: Settings) -> None:
    """The whole setup."""
    key = settings.permit_api_key.get_secret_value()
    scope = await fetch_scope(settings.permit_api_url, key)
    headers = {"Authorization": f"Bearer {key}"}
    async with httpx.AsyncClient(
        base_url=settings.permit_api_url, headers=headers, timeout=60
    ) as api:
        await write_policy(PermitRest(api), scope, settings.tenant)
    async with httpx.AsyncClient(
        base_url=settings.permit_pdp_url, headers=headers, timeout=10
    ) as pdp:
        await wait_for_pdp(pdp, settings.tenant)


def main() -> None:
    """Runs the setup with the settings from the environment."""
    logging.basicConfig(level=logging.INFO, format="%(name)s: %(message)s")
    asyncio.run(run(get_settings()))


if __name__ == "__main__":
    main()
