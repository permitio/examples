"""The Permit client, and how the app describes its resources to it.

Every check passes the resource's attributes along with its key: the attribute rules (ABAC) compare
them with the user's key, and the key lets the PDP follow the design-to-comment relation (ReBAC).
"""

from typing import Annotated, Any

from fastapi import Depends, HTTPException, Request, status
from permit import Permit
from permit.exceptions import PermitConnectionError

from app.config import Settings
from app.models import Comment, Design, User

TENANT = "default"
PDP_TIMEOUT_SECONDS = 5


def create_permit(settings: Settings) -> Permit:
    """Returns a Permit client that checks against the PDP and writes to the Permit API."""
    return Permit(
        token=settings.permit_api_key.get_secret_value(),
        pdp=settings.permit_pdp_url,
        api_url=settings.permit_api_url,
        pdp_timeout=PDP_TIMEOUT_SECONDS,
        api_timeout=10,
        # Writes go through the PDP, which waits until it has them before it answers. A check
        # right after a write then sees it: a new design can be deleted at once, for example.
        proxy_facts_via_pdp=True,
        facts_sync_timeout=10,
    )


def get_permit(request: Request) -> Permit:
    """The app's Permit client, created when the app starts."""
    return request.app.state.permit


PermitDep = Annotated[Permit, Depends(get_permit)]


def design_resource(design: Design) -> dict[str, Any]:
    """The design as a Permit resource: `design:<id>` with its `creator`."""
    return {
        "type": "design",
        "key": str(design.id),
        "tenant": TENANT,
        "attributes": {"creator": design.creator_email},
    }


def comment_resource(comment: Comment) -> dict[str, Any]:
    """The comment as a Permit resource: `comment:<id>` with its `author`."""
    return {
        "type": "comment",
        "key": str(comment.id),
        "tenant": TENANT,
        "attributes": {"author": comment.author_email},
    }


async def require(permit: Permit, user: User, action: str, resource: str | dict[str, Any]) -> None:
    """Asks the PDP whether `user` may do `action` on `resource`, and answers 403 if not."""
    try:
        # Permit check: one call per request, before the app reads or changes anything.
        allowed = await permit.check(user.email, action, resource)
    except TimeoutError as error:
        # permit 3.0 lets a PDP that is too slow raise TimeoutError; the app answers it as the
        # PermitConnectionError of a PDP that can't be reached.
        msg = f"The PDP did not answer within {PDP_TIMEOUT_SECONDS}s"
        raise PermitConnectionError(msg) from error
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Permit denied {user.email} the action {action!r} on this {_kind(resource)}",
        )


def _kind(resource: str | dict[str, Any]) -> str:
    return resource if isinstance(resource, str) else str(resource["type"])
