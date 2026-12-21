"""Who is asking: the `X-Demo-User` header the web app sets from its persona cookie.

This is a demo identity, not authentication: anyone who can reach the API can send any key. The
API is only reachable on the Compose network. A real app takes the user key from a verified
session or token instead (langchain-permit's `LangchainJWTValidationTool` validates a JWT).
"""

from fastapi import HTTPException, Request, status

from app.records import Catalog, Persona

HEADER = "X-Demo-User"


def persona_from(request: Request, catalog: Catalog) -> Persona:
    """The persona named by the header. Raises 401 when it is missing or unknown."""
    key = request.headers.get(HEADER, "")
    persona = catalog.personas.get(key)
    if persona is None:
        raise HTTPException(
            status.HTTP_401_UNAUTHORIZED, f"Send {HEADER} with one of the five persona keys"
        )
    return persona
