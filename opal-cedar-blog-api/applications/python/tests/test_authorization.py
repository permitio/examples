import json
from typing import Any

import pytest
import requests

from authorization import (
    AgentError,
    build_authorization_request,
    entity_uid,
    is_authorized,
)
from tests.fake_agent import FakeAgent, response

AGENT = "http://agent.test:8180"


def answering(status: int, body: str):
    def post(url: str, **kwargs: Any) -> requests.Response:
        return response(status, body)

    return post


def test_entity_uid_quotes_the_id():
    assert entity_uid("User", "writer@blog.app") == 'User::"writer@blog.app"'


def test_entity_uid_escapes_quotes_and_backslashes():
    assert entity_uid("User", 'a"b\\c') == 'User::"a\\"b\\\\c"'


def test_build_request_maps_user_method_path_and_body():
    assert build_authorization_request(
        "writer@blog.app", "POST", "/article/2", {"published": True}
    ) == {
        "principal": 'User::"writer@blog.app"',
        "action": 'Action::"post"',
        "resource": 'ResourceType::"article"',
        "context": {"published": True},
    }


@pytest.mark.parametrize("body", [None, "text", 42, [1, 2]])
def test_build_request_uses_empty_context_for_non_object_body(body: object):
    assert build_authorization_request("u", "GET", "/article", body)["context"] == {}


def test_build_request_root_path_has_empty_resource_type():
    assert build_authorization_request("u", "GET", "/", None)["resource"] == 'ResourceType::""'


@pytest.mark.parametrize("decision", ["Allow", "Deny"])
def test_is_authorized_returns_the_decision(decision: str):
    post = answering(200, json.dumps({"decision": decision}))
    request = build_authorization_request("u", "GET", "/article", None)
    assert is_authorized(AGENT, request, post) == decision


def test_is_authorized_posts_to_the_agent_endpoint():
    agent = FakeAgent()
    request = build_authorization_request("u", "GET", "/article", None)
    is_authorized(f"{AGENT}/", request, agent.post)
    assert agent.urls == [f"{AGENT}/v1/is_authorized"]
    assert agent.requests == [request]


def test_is_authorized_raises_when_unreachable():
    def post(url: str, **kwargs: Any) -> requests.Response:
        raise requests.ConnectionError("connection refused")

    request = build_authorization_request("u", "GET", "/article", None)
    with pytest.raises(AgentError, match="unreachable: connection refused"):
        is_authorized(AGENT, request, post)


def test_is_authorized_raises_on_error_status():
    request = build_authorization_request("u", "GET", "/article", None)
    with pytest.raises(AgentError, match="answered 400: invalid token"):
        is_authorized(AGENT, request, answering(400, "invalid token"))


def test_is_authorized_raises_on_invalid_json():
    request = build_authorization_request("u", "GET", "/article", None)
    with pytest.raises(AgentError, match="invalid JSON"):
        is_authorized(AGENT, request, answering(200, "<html>"))


@pytest.mark.parametrize("body", ['{"decision": "Maybe"}', "[]"])
def test_is_authorized_raises_without_a_decision(body: str):
    request = build_authorization_request("u", "GET", "/article", None)
    with pytest.raises(AgentError):
        is_authorized(AGENT, request, answering(200, body))
