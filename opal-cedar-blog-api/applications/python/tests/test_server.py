import logging
from typing import Any

import pytest
import requests
from flask.testing import FlaskClient

from server import create_app
from tests.fake_agent import FakeAgent

AGENT = "http://agent.test:8180"


@pytest.fixture
def agent() -> FakeAgent:
    return FakeAgent()


@pytest.fixture
def client(agent: FakeAgent) -> FlaskClient:
    return create_app(AGENT, agent.post).test_client()


@pytest.mark.parametrize(
    ("method", "path", "expected"),
    [
        ("get", "/article", '{"articles":["article1","article2","article3"]}\n'),
        ("post", "/article/2", "Article created"),
        ("put", "/article/2", "Article updated"),
        ("delete", "/article/2", "Article deleted"),
    ],
)
def test_route_runs_when_the_agent_allows(
    client: FlaskClient, method: str, path: str, expected: str
):
    res = getattr(client, method)(path, headers={"user": "admin@blog.app"})
    assert res.status_code == 200
    assert res.get_data(as_text=True) == expected


def test_get_without_a_body_is_not_rejected(client: FlaskClient, agent: FakeAgent):
    res = client.get("/article", headers={"user": "user@blog.app"})
    assert res.status_code == 200
    assert agent.requests[0]["context"] == {}


def test_denied_request_answers_403(client: FlaskClient):
    res = client.delete("/article/2", headers={"user": "writer@blog.app"})
    assert res.status_code == 403
    assert res.get_data(as_text=True) == "Access Denied"


def test_json_body_is_the_context(client: FlaskClient, agent: FakeAgent):
    client.post("/article/2", headers={"user": "writer@blog.app"}, json={"published": True})
    assert agent.requests == [
        {
            "principal": 'User::"writer@blog.app"',
            "action": 'Action::"post"',
            "resource": 'ResourceType::"article"',
            "context": {"published": True},
        }
    ]


def test_malformed_json_body_is_an_empty_context(client: FlaskClient, agent: FakeAgent):
    res = client.post(
        "/article/2",
        headers={"user": "admin@blog.app", "Content-Type": "application/json"},
        data='{"published":',
    )
    assert res.status_code == 200
    assert agent.requests[0]["context"] == {}


def test_missing_user_header_answers_401_without_asking(client: FlaskClient, agent: FakeAgent):
    res = client.get("/article")
    assert res.status_code == 401
    assert agent.requests == []


def test_unreachable_agent_answers_503_and_logs(caplog: pytest.LogCaptureFixture):
    def post(url: str, **kwargs: Any) -> requests.Response:
        raise requests.ConnectionError("connection refused")

    client = create_app(AGENT, post).test_client()
    with caplog.at_level(logging.ERROR):
        res = client.get("/article", headers={"user": "admin@blog.app"})
    assert res.status_code == 503
    assert res.get_data(as_text=True) == "Authorization service unavailable"
    assert "Authorization failed for GET /article" in caplog.text
