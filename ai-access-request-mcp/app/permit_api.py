"""Which project and environment the API key belongs to."""

from dataclasses import dataclass

import httpx


@dataclass(frozen=True)
class Scope:
    """The project and environment an environment API key belongs to."""

    project_id: str
    environment_id: str


async def fetch_scope(
    api_url: str, api_key: str, transport: httpx.AsyncBaseTransport | None = None
) -> Scope:
    """Asks Permit which project and environment the API key belongs to.

    Raises:
        RuntimeError: the key is not an environment key, or Permit refused it.
    """
    async with httpx.AsyncClient(base_url=api_url, transport=transport, timeout=30) as client:
        response = await client.get(
            "/v2/api-key/scope", headers={"Authorization": f"Bearer {api_key}"}
        )
    if response.status_code != httpx.codes.OK:
        raise RuntimeError(
            f"GET {api_url}/v2/api-key/scope answered {response.status_code}: check "
            "PERMIT_API_KEY and PERMIT_API_URL"
        )
    body = response.json()
    if not body.get("project_id") or not body.get("environment_id"):
        raise RuntimeError(
            "PERMIT_API_KEY is not an environment API key: use one from an environment"
        )
    return Scope(body["project_id"], body["environment_id"])
