"""The Permit client, and the question the API asks it: which documents may this user read?"""

from permit import Permit

from app.config import Settings

TENANT = "default"
DOCUMENT = "document"
READ = "read"


def create_permit(settings: Settings) -> Permit:
    """A Permit client that asks the PDP and writes to the Permit API."""
    return Permit(
        token=settings.permit_api_key.get_secret_value(),
        pdp=settings.permit_pdp_url,
        api_url=settings.permit_api_url,
        pdp_timeout=5,
        api_timeout=10,
    )


async def readable_document_ids(permit: Permit, user_key: str) -> list[str]:
    """The keys of the `document` instances `user_key` may `read`, as the PDP decides them.

    The PDP evaluates the ReBAC policy for every document: a `member` of a department is a
    `reader` of each document that department is `parent` of, and `reader` grants `read`.

    Raises:
        PermitConnectionError: The PDP could not be reached or refused the request.
    """
    # Permit check: one PDP call returns every document the user may act on, and how.
    permissions = await permit.get_user_permissions(user_key, resource_types=[DOCUMENT])
    required = f"{DOCUMENT}:{READ}"
    allowed: list[str] = []
    # Keys are "<resource type>:<instance key>"; a key without an instance part is the type itself.
    for resource, entry in permissions.items():
        resource_type, _, instance_key = resource.partition(":")
        if resource_type == DOCUMENT and instance_key and required in entry.get("permissions", []):
            allowed.append(instance_key)
    return sorted(allowed)
