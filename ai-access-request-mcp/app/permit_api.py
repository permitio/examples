"""Where the Permit API is, and which project and environment the API key belongs to."""

from collections.abc import Callable
from dataclasses import dataclass

import httpx

DEFAULT_API_URL = "https://api.permit.io"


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


class RedirectToApiUrl(httpx.AsyncBaseTransport):
    """Sends requests for https://api.permit.io to another Permit API, such as a local one.

    permit-mcp builds its Permit API URLs from the fixed https://api.permit.io, so without this
    its tools would ignore PERMIT_API_URL.
    """

    def __init__(self, api_url: str, inner: httpx.AsyncBaseTransport | None = None) -> None:
        self._api_url = api_url.rstrip("/")
        self._inner = inner or httpx.AsyncHTTPTransport()

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        """Rewrites the URL of a request for the default API, then sends it."""
        url = str(request.url)
        if url == DEFAULT_API_URL or url.startswith(f"{DEFAULT_API_URL}/"):
            target = httpx.URL(self._api_url + url.removeprefix(DEFAULT_API_URL))
            headers = request.headers.copy()
            headers["Host"] = target.netloc.decode()
            request = httpx.Request(
                request.method,
                target,
                headers=headers,
                content=request.content,
                extensions=request.extensions,
            )
        return await self._inner.handle_async_request(request)

    async def aclose(self) -> None:
        """Closes the transport that sends the requests."""
        await self._inner.aclose()


def client_factory(api_url: str) -> Callable[[], httpx.AsyncClient]:
    """An httpx.AsyncClient maker that sends Permit API calls to `api_url`."""

    def make() -> httpx.AsyncClient:
        return httpx.AsyncClient(transport=RedirectToApiUrl(api_url))

    return make
