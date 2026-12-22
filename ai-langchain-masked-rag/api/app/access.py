"""Every question the app asks Permit, and the role writes sharing makes.

The app holds no policy. A user's level on a record is the highest of `view_full`,
`view_masked` and `view_name` the PDP allows; no allowed action means no access.
"""

from collections.abc import Iterable, Sequence
from typing import Any, Literal

from permit import Permit
from permit.enforcement.enforcer import CheckQuery

from app.records import Document, Product
from app.redaction import LEVELS, Level
from app.settings import PermitSettings

TENANT = "default"
# How long a check may take. The SDK's default is 300 seconds, a long wait on a hung PDP.
PDP_TIMEOUT_SECONDS = 5

ShareLevel = Literal["full", "summary"]
# A share is one direct role on one document. No derivation grants these two roles.
SHARE_ROLES: dict[ShareLevel, str] = {"full": "full_reader", "summary": "summary_reader"}


def create_permit(settings: PermitSettings) -> Permit:
    """A Permit client that asks the PDP and writes role assignments through it.

    Writing through the PDP (`proxy_facts_via_pdp`) means the PDP has the new role before the
    write returns, so the next check sees it. A write the PDP cannot confirm within 10 seconds
    fails instead of answering early.
    """
    return Permit(
        token=settings.api_key.get_secret_value(),
        pdp=settings.pdp_url,
        api_url=settings.api_url,
        pdp_timeout=PDP_TIMEOUT_SECONDS,
        proxy_facts_via_pdp=True,
        facts_sync_timeout=10,
        facts_sync_timeout_policy="fail",
    )


def resource_of(record: Product | Document) -> dict[str, Any]:
    """The resource Permit is asked about. A product carries the attributes its rules read."""
    if isinstance(record, Product):
        return {
            "type": "product",
            "key": record.key,
            "tenant": TENANT,
            "attributes": {"line": record.line, "stage": record.stage},
        }
    return {"type": "document", "key": record.key, "tenant": TENANT}


def highest(allowed: Iterable[Level]) -> Level | None:
    """The highest level in `allowed`, or None when it is empty."""
    granted = set(allowed)
    return next((level for level in LEVELS if level in granted), None)


async def levels_for(
    permit: Permit, user: str, records: Sequence[Product | Document]
) -> dict[str, Level | None]:
    """The user's level on each record, from one bulk check of three actions per record."""
    checks: list[CheckQuery] = [
        {"user": user, "action": f"view_{level}", "resource": resource_of(record)}
        for record in records
        for level in LEVELS
    ]
    if not checks:
        return {}
    # Permit check: view_full, view_masked and view_name on every record, in one request.
    decisions = await permit.bulk_check(checks)
    if len(decisions) != len(checks):
        raise RuntimeError(f"The PDP answered {len(decisions)} of {len(checks)} checks")
    levels: dict[str, Level | None] = {}
    for index, record in enumerate(records):
        answers = decisions[index * len(LEVELS) : (index + 1) * len(LEVELS)]
        levels[record.key] = highest(lv for lv, ok in zip(LEVELS, answers, strict=True) if ok)
    return levels


async def can_share(permit: Permit, user: str, document: Document) -> bool:
    """Whether the user may share the document (its owners may)."""
    # Permit check: share on one document.
    return await permit.check(user, "share", resource_of(document))


async def list_shares(
    permit: Permit, document: Document, users: Iterable[str]
) -> dict[str, ShareLevel]:
    """The direct shares of a document among `users`: user key to share level."""
    roles = {role: level for level, role in SHARE_ROLES.items()}
    # Permit read, through the PDP: the document's direct role assignments.
    assignments = await permit.api.role_assignments.list(
        resource_instance_key=f"document:{document.key}", tenant_key=TENANT
    )
    wanted = set(users)
    shares: dict[str, ShareLevel] = {}
    for assignment in assignments:
        level = roles.get(assignment.role)
        # Two roles at once only happen mid-change; the higher one is the share.
        if (
            level is not None
            and assignment.user in wanted
            and shares.get(assignment.user) != "full"
        ):
            shares[assignment.user] = level
    return shares


def _assignment(user: str, role: str, document: Document) -> dict[str, str]:
    return {
        "user": user,
        "role": role,
        "resource_instance": f"document:{document.key}",
        "tenant": TENANT,
    }


async def _held_share_roles(permit: Permit, document: Document, user: str) -> set[str]:
    # Permit read, through the PDP: the user's direct roles on the document.
    assignments = await permit.api.role_assignments.list(
        user_key=user, resource_instance_key=f"document:{document.key}", tenant_key=TENANT
    )
    return {a.role for a in assignments if a.role in SHARE_ROLES.values()}


async def share(permit: Permit, document: Document, user: str, level: ShareLevel) -> None:
    """Gives `user` one share role on the document: assigns the new role, then drops the other.

    Assigning first means the user never has less access than either the old or the new level
    while the change is made.
    """
    held = await _held_share_roles(permit, document, user)
    role = SHARE_ROLES[level]
    if role not in held:
        # Permit write, through the PDP: the new share role.
        await permit.api.role_assignments.assign(_assignment(user, role, document))
    for old in sorted(held - {role}):
        # Permit write, through the PDP: the share role it replaces.
        await permit.api.role_assignments.unassign(_assignment(user, old, document))


async def unshare(permit: Permit, document: Document, user: str) -> None:
    """Removes the user's share role on the document. Roles derived from a product stay."""
    for role in sorted(await _held_share_roles(permit, document, user)):
        # Permit write, through the PDP: one share role.
        await permit.api.role_assignments.unassign(_assignment(user, role, document))
