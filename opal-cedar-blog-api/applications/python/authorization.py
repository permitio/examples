"""Builds Cedar authorization requests and asks the Cedar agent for decisions."""

import json
from collections.abc import Callable
from typing import Any, Literal, TypedDict

import requests

type Decision = Literal["Allow", "Deny"]
type Post = Callable[..., requests.Response]

AGENT_TIMEOUT_SECONDS = 5


class AuthorizationRequest(TypedDict):
    """A request to the Cedar agent's ``POST /v1/is_authorized``."""

    principal: str
    action: str
    resource: str
    context: dict[str, Any]


class AgentError(Exception):
    """The Cedar agent could not be reached, or answered with something other than a decision."""


def entity_uid(entity_type: str, entity_id: str) -> str:
    """Return a Cedar entity UID such as ``User::"writer@blog.app"``.

    The id is written as a JSON string, so a quote or backslash in it stays inside the id.
    """
    return f"{entity_type}::{json.dumps(entity_id)}"


def build_authorization_request(
    user: str, method: str, path: str, body: object
) -> AuthorizationRequest:
    """Map an HTTP request to a Cedar question.

    Args:
        user: The ``user`` header, used as the principal.
        method: The HTTP method; its lowercase form is the action.
        path: The request path; its first segment is the resource type.
        body: The parsed JSON body; a JSON object becomes the context, anything else ``{}``.

    Returns:
        The request to send to the Cedar agent.
    """
    segments = path.split("/")
    resource_type = segments[1] if len(segments) > 1 else ""
    context = body if isinstance(body, dict) else {}
    return {
        "principal": entity_uid("User", user),
        "action": entity_uid("Action", method.lower()),
        "resource": entity_uid("ResourceType", resource_type),
        "context": context,
    }


def is_authorized(
    agent_url: str, request: AuthorizationRequest, post: Post = requests.post
) -> Decision:
    """Ask the Cedar agent at ``agent_url`` for a decision.

    Args:
        agent_url: Base URL of the Cedar agent, such as ``http://opal_client:8180``.
        request: The authorization request.
        post: The function that sends the HTTP POST; tests pass a fake.

    Returns:
        ``"Allow"`` or ``"Deny"``.

    Raises:
        AgentError: The agent is unreachable or did not answer with a decision.
    """
    url = f"{agent_url.rstrip('/')}/v1/is_authorized"
    try:
        response = post(
            url,
            json=request,
            headers={"Accept": "application/json"},
            timeout=AGENT_TIMEOUT_SECONDS,
        )
    except requests.RequestException as err:
        msg = f"Cedar agent at {agent_url} is unreachable: {err}"
        raise AgentError(msg) from err
    if not response.ok:
        msg = f"Cedar agent answered {response.status_code}: {response.text}"
        raise AgentError(msg)
    try:
        decision = response.json().get("decision")
    except (ValueError, AttributeError) as err:
        msg = f"Cedar agent answered with invalid JSON: {response.text}"
        raise AgentError(msg) from err
    if decision == "Allow":
        return "Allow"
    if decision == "Deny":
        return "Deny"
    msg = f"Cedar agent answered without a decision: {response.text}"
    raise AgentError(msg)
