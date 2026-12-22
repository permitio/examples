"""A stand-in for the Permit PDP and API, for CI only. Standard library, no Permit key.

It serves, on one port, the PDP routes (`/healthy`, `/allowed`) and the Permit API routes that
the setup, the Permit SDK and permit-mcp call. Its state starts empty and fills from what the
setup writes: resource roles and their permissions, resource instances, users and role
assignments. Access requests and operation approvals live in memory; approving one assigns the
role it asks for, as Permit does, and the SDK's role unassignment removes it. Any other route gets
404, so a change that calls Permit in a new way fails the test instead of passing on a guess.

Run: `python -I e2e/mock_permit.py [port]`.
"""

import json
import logging
import re
import sys
import threading
import uuid
from datetime import UTC, datetime
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any
from urllib.parse import parse_qs, urlsplit

logger = logging.getLogger("mock_permit")

ORG, PROJECT, ENV = (uuid.uuid5(uuid.NAMESPACE_URL, name).hex for name in ("org", "proj", "env"))
# The roles Permit's operation approval element adds to the resource.
ELEMENT_ROLES = {"_Approved_": {"operate"}, "_Reviewer_": {"review", "approve", "deny"}}
SEGMENT = r"[^/]+"
FACTS = rf"/v2/facts/{SEGMENT}/{SEGMENT}"
ELEMENTS = rf"/v2/elements/{SEGMENT}/{SEGMENT}"
ACCESS_REQUESTS = (
    rf"{FACTS}/access_requests/(?P<element>{SEGMENT})/user/(?P<user>{SEGMENT})/tenant/{SEGMENT}"
)
OPERATION_APPROVALS = rf"{ELEMENTS}/config/(?P<element>{SEGMENT})/operation_approval"
REVIEW = rf"/(?P<id>{SEGMENT})/(?P<verdict>approve|deny)"
ELEMENT_REQUEST = (
    rf"{ELEMENTS}/config/{SEGMENT}/(?P<kind>access_request|operation_approval)s?/(?P<id>{SEGMENT})"
)
# The objects whose IDs permit-mcp looks up, to check that a request belongs to its settings.
METADATA = rf"(?:{ELEMENTS}/config|{FACTS}/tenants|/v2/schema/{SEGMENT}/{SEGMENT}/resources)"


def object_id(key: str) -> str:
    """The ID of the Element, tenant or resource with that key."""
    return str(uuid.uuid5(uuid.NAMESPACE_URL, key))


def now() -> str:
    """The time, as Permit formats it."""
    return datetime.now(UTC).isoformat(timespec="seconds")


def public(request: dict[str, Any]) -> dict[str, Any]:
    """A request as the API returns it, without the mock's own fields."""
    return {k: v for k, v in request.items() if not k.startswith("_")}


class State:
    """What the mock knows: the policy, the data and the requests."""

    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.permissions: dict[str, set[str]] = {k: set(v) for k, v in ELEMENT_ROLES.items()}
        self.elements: dict[str, dict[str, Any]] = {}
        self.instances: dict[str, dict[str, Any]] = {}
        self.users: dict[str, dict[str, Any]] = {}
        self.assignments: set[tuple[str, str, str]] = set()
        self.requests: list[dict[str, Any]] = []
        self.tokens: dict[str, str] = {}

    def allowed(self, user: str, action: str, instance: str) -> bool:
        """Whether a role the user has on the instance grants the action."""
        return any(
            action in self.permissions.get(role, set())
            for who, role, where in self.assignments
            if who == user and where == instance
        )

    def user(self, key: str) -> dict[str, Any]:
        """A user record in the API's shape, created if the setup has not synced it."""
        if key not in self.users:
            self.users[key] = {"key": key, "first_name": key.title()}
        record = self.users[key]
        record.setdefault("id", uuid.uuid4().hex)
        return {
            "organization_id": ORG,
            "project_id": PROJECT,
            "environment_id": ENV,
            "created_at": now(),
            "updated_at": now(),
            **record,
        }

    def user_by_id(self, ident: str) -> dict[str, Any] | None:
        """A user by key or by ID."""
        for key, record in self.users.items():
            if ident in (key, record.get("id")):
                return self.user(key)
        return None

    def create_request(
        self, kind: str, element: str, user: str, body: dict[str, Any]
    ) -> dict[str, Any] | None:
        """A new pending request, or None if the same one is pending already."""
        details = body["access_request_details"]
        instance = str(details.get("resource_instance", ""))
        role = details.get("role", "_Approved_")
        for existing in self.requests:
            if (existing["type"], existing["_user"], existing["_instance"], existing["status"]) == (
                kind,
                user,
                instance,
                "pending",
            ):
                return None
        record = self.user(user)
        request = {
            "id": str(uuid.uuid4()),
            "organization_id": ORG,
            "project_id": PROJECT,
            "environment_id": ENV,
            "type": kind,
            "status": "pending",
            "reason": body.get("reason", ""),
            "requesting_user_id": record["id"],
            "requesting_user_first_name": record.get("first_name"),
            # Permit stores the IDs of these, whatever the request named them by.
            "access_request_details": {
                **details,
                "tenant": object_id(details["tenant"]),
                "resource": object_id(details["resource"]),
                "element_config_id": object_id(element),
            },
            "created_at": now(),
            "_user": user,
            "_instance": instance,
            "_role": role,
        }
        if kind == "operation_approval":
            request["resource_instance_key"] = instance
        self.requests.append(request)
        return request

    def listed(self, kind: str, query: dict[str, str]) -> list[dict[str, Any]]:
        """The requests of one kind, filtered as the API filters them."""
        instance = query.get("resource_instance_id") or query.get("resource_instance")
        return [
            public(r)
            for r in self.requests
            if r["type"] == kind
            and (not query.get("status") or r["status"] == query["status"])
            and (not instance or r["_instance"] == instance)
        ]

    def request(self, kind: str, request_id: str) -> dict[str, Any] | None:
        """One request, by ID."""
        return next(
            (public(r) for r in self.requests if (r["type"], r["id"]) == (kind, request_id)), None
        )

    def review(self, kind: str, request_id: str, verdict: str) -> bool:
        """Approves or denies a pending request; an approval assigns its role."""
        for request in self.requests:
            if request["id"] == request_id and request["type"] == kind:
                if request["status"] != "pending":
                    return False
                request["status"] = "approved" if verdict == "approve" else "denied"
                if verdict == "approve":
                    self.assignments.add(
                        (request["_user"], request["_role"], f"restaurants:{request['_instance']}")
                    )
                return True
        return False


class Handler(BaseHTTPRequestHandler):
    """Routes the PDP and API calls to the shared state."""

    state = State()

    def do_GET(self) -> None:
        """Health, scope, resource instances, users and request lists."""
        path, query = self._target()
        state = self.state
        with state.lock:
            if path in ("/healthy", "/ready"):
                self._send(HTTPStatus.OK, {"status": "ok"})
            elif path == "/v2/api-key/scope":
                scope = {"organization_id": ORG, "project_id": PROJECT, "environment_id": ENV}
                self._send(HTTPStatus.OK, scope)
            elif re.fullmatch(rf"{FACTS}/resource_instances", path):
                self._send(HTTPStatus.OK, list(state.instances.values()))
            elif match := re.fullmatch(rf"{FACTS}/users/(?P<id>{SEGMENT})", path):
                user = state.user_by_id(match["id"])
                self._send(HTTPStatus.OK if user else HTTPStatus.NOT_FOUND, user or {})
            elif re.fullmatch(ACCESS_REQUESTS, path):
                if not (query.get("resource_instance_id") or query.get("resource_instance")):
                    title = "For ReBAC Elements, the resource instance ID must be specified."
                    self._send(HTTPStatus.BAD_REQUEST, {"title": title})
                else:
                    self._send(HTTPStatus.OK, {"data": state.listed("access_request", query)})
            elif re.fullmatch(OPERATION_APPROVALS, path):
                self._send(HTTPStatus.OK, {"data": state.listed("operation_approval", query)})
            elif match := re.fullmatch(rf"{METADATA}/(?P<key>{SEGMENT})", path):
                scope = {"organization_id": ORG, "project_id": PROJECT, "environment_id": ENV}
                key = match["key"]
                found = {**state.elements.get(key, {}), **scope, "id": object_id(key), "key": key}
                self._send(HTTPStatus.OK, found)
            elif match := re.fullmatch(ELEMENT_REQUEST, path):
                request = state.request(match["kind"], match["id"])
                if self._elements_user() is None:
                    self._send(HTTPStatus.UNAUTHORIZED, {"title": "Not logged in to Elements"})
                elif request is None:
                    self._not_found()
                else:
                    self._send(HTTPStatus.OK, request)
            else:
                self._not_found()

    def do_POST(self) -> None:
        """Decisions, the setup's writes, logins and new requests."""
        path, _ = self._target()
        body = self._body()
        state = self.state
        with state.lock:
            if path == "/allowed":
                resource = body["resource"]
                instance = f"{resource['type']}:{resource.get('key', '')}"
                decision = state.allowed(body["user"]["key"], body["action"], instance)
                self._send(HTTPStatus.OK, {"allow": decision})
            elif re.fullmatch(r"/v2/schema/.+", path):
                if path.endswith("/roles"):
                    state.permissions[body["key"]] = set(body.get("permissions", []))
                self._send(HTTPStatus.OK, {"id": uuid.uuid4().hex, **body})
            elif re.fullmatch(rf"{ELEMENTS}/config", path):
                state.elements[body["key"]] = body
                self._send(HTTPStatus.OK, {"id": uuid.uuid4().hex, **body})
            elif re.fullmatch(rf"{FACTS}/resource_instances", path):
                key = f"{body['resource']}:{body['key']}"
                state.instances[key] = {"id": uuid.uuid4().hex, **body}
                self._send(HTTPStatus.OK, state.instances[key])
            elif re.fullmatch(rf"{FACTS}/role_assignments/bulk", path):
                for item in body:
                    state.assignments.add((item["user"], item["role"], item["resource_instance"]))
                self._send(HTTPStatus.OK, {"assignments_created": len(body)})
            elif path == "/v2/auth/elements_login_as":
                token = uuid.uuid4().hex
                state.tokens[token] = body["user_id"]
                login = {"redirect_url": "http://mock/login", "element_bearer_token": token}
                self._send(HTTPStatus.OK, login)
            elif match := re.fullmatch(ACCESS_REQUESTS, path):
                self._create("access_request", match["element"], match["user"], body)
            elif match := re.fullmatch(OPERATION_APPROVALS, path):
                user = self._elements_user()
                if user is None:
                    self._send(HTTPStatus.UNAUTHORIZED, {"title": "Not logged in to Elements"})
                else:
                    self._create("operation_approval", match["element"], user, body)
            else:
                self._not_found()

    def do_PATCH(self) -> None:
        """The setup's updates."""
        path, _ = self._target()
        body = self._body()
        state = self.state
        with state.lock:
            if match := re.fullmatch(rf"/v2/schema/.+/roles/(?P<role>{SEGMENT})", path):
                state.permissions[match["role"]] = set(body.get("permissions", []))
            elif match := re.fullmatch(rf"{FACTS}/resource_instances/(?P<key>{SEGMENT})", path):
                state.instances.setdefault(match["key"], {}).update(body)
            elif not re.fullmatch(rf"(/v2/schema/.+|{ELEMENTS}/config/{SEGMENT})", path):
                self._not_found()
                return
            self._send(HTTPStatus.OK, {"id": uuid.uuid4().hex, **body})

    def do_PUT(self) -> None:
        """User sync, and approving or denying requests."""
        path, _ = self._target()
        body = self._body()
        state = self.state
        with state.lock:
            if match := re.fullmatch(rf"{FACTS}/users/(?P<key>{SEGMENT})", path):
                state.users.setdefault(match["key"], {}).update(body)
                self._send(HTTPStatus.OK, state.user(match["key"]))
            elif match := (
                re.fullmatch(ACCESS_REQUESTS + REVIEW, path)
                or re.fullmatch(OPERATION_APPROVALS + REVIEW, path)
            ):
                kind = "access_request" if "/access_requests/" in path else "operation_approval"
                if state.review(kind, match["id"], match["verdict"]):
                    self._send(HTTPStatus.OK, state.request(kind, match["id"]))
                else:
                    self._send(HTTPStatus.CONFLICT, {"title": "The request is not pending"})
            else:
                self._not_found()

    def do_DELETE(self) -> None:
        """The SDK's role unassignment."""
        path, _ = self._target()
        body = self._body()
        state = self.state
        with state.lock:
            if match := re.fullmatch(rf"{FACTS}/users/(?P<key>{SEGMENT})/roles", path):
                assignment = (match["key"], body["role"], body.get("resource_instance", ""))
                if assignment in state.assignments:
                    state.assignments.discard(assignment)
                    self._send(HTTPStatus.NO_CONTENT, None)
                else:
                    not_found = {
                        "id": uuid.uuid4().hex,
                        "title": "We could not find the requested object/s",
                        "error_code": "NOT_FOUND",
                    }
                    self._send(HTTPStatus.NOT_FOUND, not_found)
            else:
                self._not_found()

    def _elements_user(self) -> str | None:
        """The user whose Elements login the request carries."""
        token = self.headers.get("Authorization", "").removeprefix("Bearer ")
        return self.state.tokens.get(token)

    def _create(self, kind: str, element: str, user: str, body: dict[str, Any]) -> None:
        request = self.state.create_request(kind, element, user, body)
        if request is None:
            self._send(HTTPStatus.CONFLICT, {"title": "This accessrequest already exists"})
        else:
            self._send(HTTPStatus.OK, public(request))

    def _target(self) -> tuple[str, dict[str, str]]:
        parts = urlsplit(self.path)
        return parts.path, {k: v[0] for k, v in parse_qs(parts.query).items()}

    def _body(self) -> Any:  # noqa: ANN401
        length = int(self.headers.get("Content-Length", "0"))
        return json.loads(self.rfile.read(length) or b"{}")

    def _not_found(self) -> None:
        self._send(
            HTTPStatus.NOT_FOUND, {"detail": f"mock Permit has no {self.command} {self.path}"}
        )

    def _send(self, status: HTTPStatus, payload: object) -> None:
        data = b"" if payload is None else json.dumps(payload).encode()
        self.send_response(status)
        if data:
            self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, format: str, *args: object) -> None:
        """Logs each request, so `docker compose logs pdp` shows what was asked."""
        logger.info(format, *args)


def main() -> None:
    """Serves on the port given as the first argument (7000)."""
    logging.basicConfig(level=logging.INFO, stream=sys.stdout)
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 7000
    # The container's address: Compose publishes the port on 127.0.0.1 only.
    server = ThreadingHTTPServer(("0.0.0.0", port), Handler)  # noqa: S104
    logger.info("mock Permit on port %d", port)
    server.serve_forever()


if __name__ == "__main__":
    main()
