from collections.abc import AsyncGenerator, Iterator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from permit_mcp import ConfigError
from starlette.websockets import WebSocketDisconnect

from app import db
from app.agent import Message, Reply, ToolCall, ToolSpec
from app.auth import create_token
from app.main import Runtime, app, build_runtime
from tests.fakes import FakeModel, FakeSession, make_settings, text_result

SECRET = "a-test-secret-of-at-least-32-bytes"


class FailingModel:
    async def reply(self, history: list[Message], tools: list[ToolSpec], system: str) -> Reply:
        raise RuntimeError("model down")


def runtime(tmp_path: Path, model: Any, session: FakeSession) -> Runtime:
    settings = make_settings(tmp_path)
    db.init_db(settings.db_path)

    @asynccontextmanager
    async def sessions(username: str) -> AsyncGenerator[FakeSession]:
        session.usernames.append(username)
        yield session

    return Runtime(settings, SECRET, model, "fake-model", sessions)


@pytest.fixture
def session() -> FakeSession:
    return FakeSession({"list_dishes": text_result('{"name": "Fries", "price": 3.49}')})


@pytest.fixture
def client(tmp_path: Path, session: FakeSession) -> Iterator[TestClient]:
    model = FakeModel(
        Reply("", [ToolCall("1", "list_dishes", {"restaurant_id": "burger-bonanza"})]),
        Reply("Fries, $3.49.", []),
    )
    app.state.runtime = runtime(tmp_path, model, session)
    yield TestClient(app)
    del app.state.runtime


def test_health(client: TestClient) -> None:
    assert client.get("/health").json() == {"status": "ok", "model": "fake-model"}


def test_the_page_is_served(client: TestClient) -> None:
    response = client.get("/")
    assert response.status_code == 200
    assert "<title>" in response.text


def test_sign_in(client: TestClient) -> None:
    response = client.post("/token", data={"username": "joe", "password": "joe_password"})
    body = response.json()
    assert (body["username"], body["role"], body["token_type"]) == ("joe", "parent", "bearer")
    assert body["access_token"]


@pytest.mark.parametrize(("username", "password"), [("joe", "wrong"), ("nobody", "x")])
def test_sign_in_refused(client: TestClient, username: str, password: str) -> None:
    response = client.post("/token", data={"username": username, "password": password})
    assert response.status_code == 401


@pytest.mark.parametrize("first", [{"token": "forged"}, {"message": "hi"}, ["token"]])
def test_the_chat_needs_a_valid_token_first(client: TestClient, first: object) -> None:
    with client.websocket_connect("/ws/chat") as ws:
        ws.send_json(first)
        with pytest.raises(WebSocketDisconnect) as closed:
            ws.receive_json()
    assert closed.value.code == 1008


def test_a_chat(client: TestClient, session: FakeSession) -> None:
    with client.websocket_connect("/ws/chat") as ws:
        ws.send_json({"token": create_token("rose", SECRET, 5)})
        ready = ws.receive_json()
        assert (ready["type"], ready["username"], ready["role"]) == ("ready", "rose", "child")
        assert "approve_access_request" not in ready["tools"]

        ws.send_json({"message": "   "})
        ws.send_json({"message": "Dishes at Burger Bonanza?"})
        events = [ws.receive_json() for _ in range(3)]

    assert [e["type"] for e in events] == ["tool", "text", "done"]
    assert events[1]["content"] == "Fries, $3.49."
    # The MCP server is the one of the user the token names.
    assert session.usernames == ["rose"]
    assert session.calls == [("list_dishes", {"restaurant_id": "burger-bonanza"})]


def test_the_app_refuses_a_plain_http_api_that_is_not_local(tmp_path: Path) -> None:
    settings = make_settings(tmp_path, permit_api_url="http://permit.test")
    with pytest.raises(ConfigError, match=r"PERMIT_API_URL.*must use HTTPS"):
        build_runtime(settings)


def test_a_model_failure_is_reported_and_the_chat_goes_on(
    tmp_path: Path, session: FakeSession
) -> None:
    app.state.runtime = runtime(tmp_path, FailingModel(), session)
    try:
        with TestClient(app).websocket_connect("/ws/chat") as ws:
            ws.send_json({"token": create_token("joe", SECRET, 5)})
            ws.receive_json()
            ws.send_json({"message": "hello"})
            error, done = ws.receive_json(), ws.receive_json()
    finally:
        del app.state.runtime
    assert error == {"type": "error", "content": "The agent failed: model down"}
    assert done == {"type": "done"}
