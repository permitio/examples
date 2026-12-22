"""Stand-ins for the two APIs the script calls, at the network boundary.

`FakeAuth0` answers like the Auth0 Management API (https://auth0.com/docs/api/management/v2) and
`FakePermit` like the Permit API. Both keep their state in memory.
"""

import json
import re
import time
from http.server import BaseHTTPRequestHandler
from typing import Any
from urllib.parse import parse_qs, unquote, urlsplit

AUTH0_TOKEN = "fake-auth0-token"
PERMIT_TOKEN = "fake-permit-token"
ID = "11111111-1111-4111-8111-111111111111"
SCOPE = {"organization_id": ID, "project_id": ID, "environment_id": ID}
STAMP = "2026-01-01T00:00:00+00:00"

Answer = tuple[int, dict[str, str], Any]


def auth0_role(name: str, description: str = "") -> dict[str, str]:
    return {"id": f"rol_{name.encode().hex()[:16]}", "name": name, "description": description}


class FakeAuth0:
    """`GET /api/v2/roles` and `GET /api/v2/users/{id}/roles`, with pages and rate limits."""

    def __init__(self) -> None:
        self.roles: list[dict[str, str]] = []
        self.user_roles: dict[str, list[dict[str, str]]] = {}
        self.max_per_page = 100
        self.requests: list[str] = []
        self.rate_limited: dict[str, int] = {}  # path -> how many requests to refuse with a 429
        self.unreachable: set[str] = set()  # paths whose connection fails
        self.expired_after: int | None = None  # refuse the token after this many requests

    def respond(self, url: str, authorization: str | None) -> Answer:
        parts = urlsplit(url)
        path = unquote(parts.path)
        query = {name: values[0] for name, values in parse_qs(parts.query).items()}
        self.requests.append(f"{path}?page={query.get('page', '0')}")
        expired = self.expired_after is not None and len(self.requests) > self.expired_after
        if authorization != f"Bearer {AUTH0_TOKEN}" or expired:
            return self._error(401, "Unauthorized", "Expired token received")
        if self.rate_limited.get(path):
            self.rate_limited[path] -= 1
            status, headers, body = self._error(429, "Too Many Requests", "Global limit reached")
            headers = {
                "x-ratelimit-limit": "2",
                "x-ratelimit-remaining": "0",
                "x-ratelimit-reset": str(int(time.time()) + 2),
            }
            return status, headers, body
        if path == "/api/v2/roles":
            return self._page(self.roles, query)
        if match := re.fullmatch(r"/api/v2/users/(.+)/roles", path):
            if match[1] not in self.user_roles:
                return self._error(404, "Not Found", "The user does not exist.")
            return self._page(self.user_roles[match[1]], query)
        return self._error(404, "Not Found", "Not Found")

    def _page(self, roles: list[dict[str, str]], query: dict[str, str]) -> Answer:
        limit = min(int(query.get("per_page", "50")), self.max_per_page)
        start = int(query.get("page", "0")) * limit
        items = roles[start : start + limit]
        if query.get("include_totals") != "true":
            return 200, {}, items
        return 200, {}, {"roles": items, "start": start, "limit": limit, "total": len(roles)}

    @staticmethod
    def _error(status: int, error: str, message: str) -> Answer:
        return status, {}, {"statusCode": status, "error": error, "message": message}


class FakePermit:
    """The tenants, roles and users of one Permit environment."""

    def __init__(self) -> None:
        self.tenants = {"default"}
        self.roles: dict[str, dict[str, Any]] = {}
        self.users: dict[str, dict[str, Any]] = {}
        self.assignments: set[tuple[str, str, str]] = set()  # user, role, tenant
        self.writes: list[str] = []
        self.failing_users: set[str] = set()

    def respond(self, method: str, url: str, authorization: str | None, body: Any) -> Answer:
        parts = urlsplit(url)
        path = unquote(parts.path)
        if authorization != f"Bearer {PERMIT_TOKEN}":
            return 401, {}, {"detail": "Invalid credentials"}
        if path == "/v2/api-key/scope":
            return 200, {}, SCOPE
        if method != "GET":
            self.writes.append(f"{method} {path}")
        path = re.sub(r"^/v2/(facts|schema)/[^/]+/[^/]+", "", path)
        if match := re.fullmatch(r"/tenants/(.+)", path):
            return self._tenant(match[1])
        if path == "/roles":
            return self._create_role(body) if method == "POST" else self._list_roles(parts.query)
        if match := re.fullmatch(r"/users/([^/]+)/roles", path):
            return self._assign(match[1], body)
        if match := re.fullmatch(r"/users/([^/]+)", path):
            return self._sync(match[1], body)
        return self._not_found()

    def _tenant(self, key: str) -> Answer:
        if key not in self.tenants:
            return self._not_found()
        return 200, {}, self._object({"key": key, "name": key, "last_action_at": STAMP})

    def _list_roles(self, query: str) -> Answer:
        params = parse_qs(query)
        size = int(params["per_page"][0])
        start = (int(params["page"][0]) - 1) * size
        return 200, {}, list(self.roles.values())[start : start + size]

    def _create_role(self, body: dict[str, Any]) -> Answer:
        self.roles[body["key"]] = self._object(body)
        return 200, {}, self.roles[body["key"]]

    def _sync(self, key: str, body: dict[str, Any]) -> Answer:
        if key in self.failing_users:
            return 500, {}, {"detail": "Internal error"}
        self.users[key] = {**self.users.get(key, {}), **self._object(body)}
        return 200, {}, self.users[key]

    def _assign(self, user: str, body: dict[str, str]) -> Answer:
        if user not in self.users or body["role"] not in self.roles:
            return self._not_found()
        self.assignments.add((user, body["role"], body["tenant"]))
        ids = {"user_id": ID, "role_id": ID, "tenant_id": ID}
        return 200, {}, self._object({"user": user, **body, **ids})

    @staticmethod
    def _object(fields: dict[str, Any]) -> dict[str, Any]:
        return {**fields, **SCOPE, "id": ID, "created_at": STAMP, "updated_at": STAMP}

    @staticmethod
    def _not_found() -> Answer:
        title = "We could not find the requested object/s"
        body = {"id": ID, "title": title, "error_code": "NOT_FOUND", "message": "No such object."}
        return 404, {}, body


def permit_handler(fake: FakePermit) -> type[BaseHTTPRequestHandler]:
    """An HTTP handler that answers with `fake`, so the Permit SDK sends real requests."""

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"
        # Headers and body are two writes; on Linux, Nagle would hold the second back for 40 ms.
        disable_nagle_algorithm = True

        def _answer(self) -> None:
            raw = self.rfile.read(int(self.headers.get("Content-Length", "0")))
            status, _, body = fake.respond(
                self.command,
                self.path,
                self.headers.get("Authorization"),
                json.loads(raw) if raw else None,
            )
            data = json.dumps(body).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        do_GET = do_POST = do_PUT = _answer

        def log_message(self, format: str, *args: object) -> None:
            """Keep the test output clean."""

    return Handler
