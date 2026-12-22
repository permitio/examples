import httpx
import pytest

from app.permit_api import Scope, fetch_scope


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
