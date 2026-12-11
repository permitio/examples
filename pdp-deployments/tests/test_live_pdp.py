"""Checks a running PDP from any of the examples against a real Permit environment.

Skipped unless PDP_URL and PERMIT_API_KEY are set. The test writes a small policy into the
environment the key belongs to (resource `document`, roles `reader` and `editor`, users `jane` and
`bob` in tenant `default`), so point it at an environment you use for testing. Writing it twice
changes nothing.

    PDP_URL=http://localhost:7766 PERMIT_API_KEY=... uv run pytest tests/test_live_pdp.py
"""

import json
import os
import time
import urllib.error
import urllib.request
from typing import Any

import pytest

PDP_URL = os.environ.get("PDP_URL", "").rstrip("/")
API_KEY = os.environ.get("PERMIT_API_KEY", "")
API_URL = os.environ.get("PERMIT_API_URL", "https://api.permit.io").rstrip("/")

pytestmark = pytest.mark.skipif(
    not (PDP_URL and API_KEY), reason="set PDP_URL and PERMIT_API_KEY to check a running PDP"
)

SCHEMA: list[tuple[str, dict[str, Any]]] = [
    (
        "schema/resources",
        {"key": "document", "name": "Document", "actions": {"read": {}, "write": {}}},
    ),
    ("schema/roles", {"key": "reader", "name": "Reader", "permissions": ["document:read"]}),
    (
        "schema/roles",
        {"key": "editor", "name": "Editor", "permissions": ["document:read", "document:write"]},
    ),
    ("facts/tenants", {"key": "default", "name": "Default"}),
    ("facts/users", {"key": "jane"}),
    ("facts/users", {"key": "bob"}),
    ("facts/role_assignments", {"user": "jane", "role": "reader", "tenant": "default"}),
    ("facts/role_assignments", {"user": "bob", "role": "editor", "tenant": "default"}),
]

# user, action, expected decision. alice has no role.
DECISIONS = [
    ("jane", "read", True),
    ("jane", "write", False),
    ("bob", "read", True),
    ("bob", "write", True),
    ("alice", "read", False),
    ("alice", "write", False),
]


def _request(
    url: str, body: dict[str, Any] | None = None, api_key: str | None = API_KEY
) -> tuple[int, Any]:
    headers = {"Content-Type": "application/json"}
    if api_key is not None:
        headers["Authorization"] = f"Bearer {api_key}"
    data = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(url, data=data, headers=headers)  # noqa: S310 - test URLs
    try:
        with urllib.request.urlopen(request, timeout=10) as response:  # noqa: S310 - test URLs
            return response.status, json.loads(response.read() or b"null")
    except urllib.error.HTTPError as error:
        return error.code, error.read().decode()


def _allowed(user: str, action: str) -> bool:
    status, body = _request(
        f"{PDP_URL}/allowed",
        {
            "user": {"key": user},
            "action": action,
            "resource": {"type": "document", "tenant": "default"},
        },
    )
    assert status == 200, f"/allowed for {user} {action} answered {status}: {body}"
    return body["allow"]


@pytest.fixture(scope="module")
def seeded_policy() -> None:
    status, scope = _request(f"{API_URL}/v2/api-key/scope")
    assert status == 200, f"{API_URL}/v2/api-key/scope answered {status}: check the key and URL"
    base = f"{API_URL}/v2/{{kind}}/{scope['project_id']}/{scope['environment_id']}/{{path}}"
    for path, body in SCHEMA:
        kind, _, rest = path.partition("/")
        status, answer = _request(base.format(kind=kind, path=rest), body)
        assert status in (200, 201, 409), f"POST {path} {body} answered {status}: {answer}"
    # The PDP picks up policy changes within seconds; wait until bob's write is allowed.
    deadline = time.monotonic() + 60
    while not _allowed("bob", "write"):
        assert time.monotonic() < deadline, "the PDP did not pick up the policy within 60 s"
        time.sleep(2)


@pytest.mark.parametrize("path", ["/health", "/healthy", "/ready"])
def test_health_paths_answer_ok_without_a_key(path: str) -> None:
    status, body = _request(f"{PDP_URL}{path}", api_key=None)
    assert status == 200
    assert body["status"] == "ok"


@pytest.mark.parametrize(("api_key", "status"), [(None, 401), ("not-a-key", 403)])
def test_checks_need_the_environment_key(api_key: str | None, status: int) -> None:
    body = {"user": {"key": "jane"}, "action": "read", "resource": {"type": "document"}}
    assert _request(f"{PDP_URL}/allowed", body, api_key=api_key)[0] == status


@pytest.mark.usefixtures("seeded_policy")
@pytest.mark.parametrize(("user", "action", "allow"), DECISIONS)
def test_decisions_follow_the_roles(user: str, action: str, allow: bool) -> None:
    assert _allowed(user, action) is allow
