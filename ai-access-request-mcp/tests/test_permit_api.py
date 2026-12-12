import httpx
import pytest

from app.permit_api import RedirectToApiUrl, Scope, fetch_scope


def scope_answer(status: int, body: object) -> httpx.MockTransport:
    def answer(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/v2/api-key/scope"
        assert request.headers["Authorization"] == "Bearer the-key"
        return httpx.Response(status, json=body)

    return httpx.MockTransport(answer)


async def test_fetch_scope() -> None:
    transport = scope_answer(200, {"project_id": "p", "environment_id": "e"})
    assert await fetch_scope("http://permit.test", "the-key", transport) == Scope("p", "e")


async def test_fetch_scope_refused() -> None:
    with pytest.raises(RuntimeError, match="answered 401: check PERMIT_API_KEY"):
        await fetch_scope("http://permit.test", "the-key", scope_answer(401, {}))


async def test_fetch_scope_of_a_project_key() -> None:
    transport = scope_answer(200, {"project_id": "p", "environment_id": None})
    with pytest.raises(RuntimeError, match="not an environment API key"):
        await fetch_scope("http://permit.test", "the-key", transport)


class Recorder(httpx.AsyncBaseTransport):
    def __init__(self) -> None:
        self.requests: list[httpx.Request] = []

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        return httpx.Response(200)


async def test_requests_for_the_default_api_go_to_the_configured_one() -> None:
    inner = Recorder()
    async with httpx.AsyncClient(
        transport=RedirectToApiUrl("http://localhost:8000/", inner)
    ) as client:
        await client.post("https://api.permit.io/v2/facts/x?y=1", json={"a": 1})
        await client.get("https://pdp.example/allowed")

    moved, untouched = inner.requests
    assert str(moved.url) == "http://localhost:8000/v2/facts/x?y=1"
    assert moved.headers["Host"] == "localhost:8000"
    assert moved.method == "POST"
    assert moved.content == b'{"a":1}'
    assert str(untouched.url) == "https://pdp.example/allowed"


async def test_a_lookalike_host_is_not_redirected() -> None:
    inner = Recorder()
    async with httpx.AsyncClient(transport=RedirectToApiUrl("http://local", inner)) as client:
        await client.get("https://api.permit.io.evil.test/v2")
    assert inner.requests[0].url.host == "api.permit.io.evil.test"
