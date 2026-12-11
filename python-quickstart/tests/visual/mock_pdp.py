"""A stand-in for Permit's PDP (and the one Permit API call the SDK makes), for CI only.

CI has no Permit environment, so the browser test runs the app against this instead of
`permitio/pdp-v2`. It answers the routes the app and the setup use:

- `POST /allowed` and `POST /allowed/bulk`: decisions from `pdp_policy.json`, which mirrors
  `terraform/main.tf` (RBAC roles, the ABAC attribute rules, the ReBAC owner-to-moderator
  derivation), and from the facts written below.
- `/facts/...`: the user, role assignment, resource instance and relationship tuple writes the SDK
  sends through the PDP (`proxy_facts_via_pdp=True`). It keeps them in memory.
- `GET /v2/api-key/scope`: the SDK asks the Permit API which environment its key is for.
- `GET /healthy` and `GET /ready`.

Standard library only, so it runs in the app's pinned Python image:
`python mock_pdp.py pdp_policy.json [port]`.
"""

import json
import sys
import threading
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlsplit

ORGANIZATION_ID = "00000000-0000-4000-8000-000000000001"
PROJECT_ID = "00000000-0000-4000-8000-000000000002"
ENVIRONMENT_ID = "00000000-0000-4000-8000-000000000003"

Json = dict[str, Any]


@dataclass
class Facts:
    """What the app and the setup wrote, as the PDP would know it."""

    tenant_roles: dict[str, set[str]] = field(default_factory=dict)
    instances: dict[str, Json] = field(default_factory=dict)
    instance_roles: set[tuple[str, str, str]] = field(default_factory=set)
    tuples: set[tuple[str, str, str]] = field(default_factory=set)

    def delete_instance(self, instance: str) -> None:
        """Removes the instance with its role assignments and relations, as Permit does."""
        self.instances.pop(instance, None)
        self.instance_roles = {fact for fact in self.instance_roles if fact[2] != instance}
        self.tuples = {fact for fact in self.tuples if instance not in (fact[0], fact[2])}


def decide(policy: Json, facts: Facts, user: str, action: str, resource: Json) -> bool:
    """Whether `user` may do `action` on `resource`, by the policy's RBAC, ABAC and ReBAC rules."""
    kind = resource["type"]
    roles = facts.tenant_roles.get(user, set())
    for role in roles:
        if action in policy["tenant_roles"].get(role, {}).get(kind, []):
            return True

    attributes = resource.get("attributes") or {}
    for rule in policy["attribute_rules"]:
        if (
            rule["resource"] == kind
            and action in rule["actions"]
            and roles.intersection(rule["roles"])
            and attributes.get(rule["attribute"]) == user
        ):
            return True

    key = resource.get("key")
    if not key:
        return False
    instance = f"{kind}:{key}"
    held = {role for who, role, on in facts.instance_roles if who == user and on == instance}
    for derivation in policy["role_derivations"]:
        if derivation["resource"] != kind:
            continue
        for subject, relation, related in facts.tuples:
            if (
                related == instance
                and relation == derivation["linked_by"]
                and subject.startswith(f"{derivation['on_resource']}:")
                and (user, derivation["role"], subject) in facts.instance_roles
            ):
                held.add(derivation["to_role"])
    granted = policy["resource_roles"].get(kind, {})
    return any(action in granted.get(role, []) for role in held)


def _read_model(body: Json) -> Json:
    """`body` with the ids and dates the SDK's `*Read` models require."""
    now = datetime.now(UTC).isoformat()
    filler = {
        "organization_id": ORGANIZATION_ID,
        "project_id": PROJECT_ID,
        "environment_id": ENVIRONMENT_ID,
        "created_at": now,
        "updated_at": now,
    }
    for name in (
        "id",
        "user_id",
        "role_id",
        "tenant_id",
        "resource_id",
        "subject_id",
        "relation_id",
        "object_id",
    ):
        filler[name] = str(uuid.uuid4())
    return {**filler, **body}


class MockPdp:
    """The routes, over one policy and one set of facts."""

    def __init__(self, policy: Json) -> None:
        self.policy = policy
        self.facts = Facts()
        self.lock = threading.Lock()

    def allowed(self, body: Json) -> Json:
        user = body["user"]["key"]
        return {"allow": decide(self.policy, self.facts, user, body["action"], body["resource"])}

    def handle(self, method: str, path: str, query: dict[str, list[str]], body: Any) -> Any:
        """Answers one request: the response body, or raises `LookupError` for a 404."""
        parts = [part for part in path.split("/") if part]
        with self.lock:
            match method, parts:
                case "GET", ["healthy" | "ready"]:
                    return {"status": "ok"}
                case "GET", ["v2", "api-key", "scope"]:
                    return {
                        "organization_id": ORGANIZATION_ID,
                        "project_id": PROJECT_ID,
                        "environment_id": ENVIRONMENT_ID,
                    }
                case "POST", ["allowed"]:
                    return self.allowed(body)
                case "POST", ["allowed", "bulk"]:
                    return {"allow": [self.allowed(check) for check in body]}
                case "PUT", ["facts", "users", key]:
                    return _read_model({**body, "key": key})
                case "POST", ["facts", "users", user, "roles"]:
                    self.facts.tenant_roles.setdefault(user, set()).add(body["role"])
                    return _read_model({**body, "user": user})
                case "POST", ["facts", "role_assignments"]:
                    if body.get("resource_instance"):
                        fact = (body["user"], body["role"], body["resource_instance"])
                        self.facts.instance_roles.add(fact)
                    else:
                        self.facts.tenant_roles.setdefault(body["user"], set()).add(body["role"])
                    return _read_model(body)
                case "GET", ["facts", "resource_instances"]:
                    kind = query.get("resource", [""])[0]
                    page = int(query.get("page", ["1"])[0])
                    per_page = int(query.get("per_page", ["100"])[0])
                    found = [i for i in self.facts.instances.values() if i["resource"] == kind]
                    return found[(page - 1) * per_page : page * per_page]
                case "POST", ["facts", "resource_instances"]:
                    instance = _read_model(body)
                    self.facts.instances[f"{body['resource']}:{body['key']}"] = instance
                    return instance
                case "PATCH", ["facts", "resource_instances", instance]:
                    if instance not in self.facts.instances:
                        raise LookupError(instance)
                    self.facts.instances[instance].update(body)
                    return self.facts.instances[instance]
                case "DELETE", ["facts", "resource_instances", instance]:
                    self.facts.delete_instance(instance)
                    return None
                case "POST", ["facts", "relationship_tuples"]:
                    self.facts.tuples.add((body["subject"], body["relation"], body["object"]))
                    return _read_model(body)
                case _:
                    raise LookupError(path)


def make_handler(pdp: MockPdp) -> type[BaseHTTPRequestHandler]:
    """A request handler class bound to `pdp`."""

    class Handler(BaseHTTPRequestHandler):
        def _answer(self) -> None:
            url = urlsplit(self.path)
            length = int(self.headers.get("Content-Length") or 0)
            raw = self.rfile.read(length) if length else b""
            body = json.loads(raw) if raw else None
            try:
                result = pdp.handle(self.command, url.path, parse_qs(url.query), body)
            except LookupError:
                self._send(
                    HTTPStatus.NOT_FOUND, {"detail": f"mock PDP: no {self.command} {url.path}"}
                )
                return
            if result is None:
                self._send(HTTPStatus.NO_CONTENT, None)
            else:
                self._send(HTTPStatus.OK, result)

        def _send(self, status: HTTPStatus, payload: Any) -> None:
            data = b"" if payload is None else json.dumps(payload).encode()
            self.send_response(status)
            if payload is not None:
                self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        do_GET: Callable[..., None] = _answer
        do_POST: Callable[..., None] = _answer
        do_PUT: Callable[..., None] = _answer
        do_PATCH: Callable[..., None] = _answer
        do_DELETE: Callable[..., None] = _answer

    return Handler


def main() -> None:
    """Serves the mock on `0.0.0.0:<port>` (default 7000, the PDP's port) until stopped."""
    policy = json.loads(Path(sys.argv[1]).read_text())
    port = int(sys.argv[2]) if len(sys.argv) > 2 else 7000
    server = ThreadingHTTPServer(("0.0.0.0", port), make_handler(MockPdp(policy)))  # noqa: S104 - a container's port
    print(f"mock PDP listening on :{port}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
