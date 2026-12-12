"""A stand-in for the Cedar agent's ``POST /v1/is_authorized``."""

import json
from typing import Any

import requests

from authorization import AuthorizationRequest


def response(status: int, body: str) -> requests.Response:
    """Build a ``requests.Response`` the way the network would."""
    result = requests.Response()
    result.status_code = status
    result._content = body.encode()
    return result


class FakeAgent:
    """Allows the admin anything and everyone ``get``; records every request it receives."""

    def __init__(self) -> None:
        self.requests: list[AuthorizationRequest] = []
        self.urls: list[str] = []

    def post(self, url: str, **kwargs: Any) -> requests.Response:
        self.urls.append(url)
        auth_request: AuthorizationRequest = kwargs["json"]
        self.requests.append(auth_request)
        allowed = (
            auth_request["principal"] == 'User::"admin@blog.app"'
            or auth_request["action"] == 'Action::"get"'
        )
        return response(200, json.dumps({"decision": "Allow" if allowed else "Deny"}))
