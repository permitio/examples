"""A stand-in for the Permit PDP that replays `pdp_fixture.json`. Standard library only.

`record_fixture.py` recorded the fixture from a real PDP running this example's policy. It holds
named states: the seed, and the seed plus each share the tests make. Each state has the PDP's
decision for every persona, action and record, its `/user-permissions` answer for each persona's
documents, and the documents' direct role assignments. The stand-in holds no policy: it answers
from the current state, and a role assignment written or removed through it moves it to the
recorded state that holds the resulting shares. A request the fixture has no answer for gets a
500, never a guessed deny or allow.

It also answers `GET /v2/api-key/scope`, the one Permit API read the SDK makes before its first
role-assignment call, so the API can point PERMIT_API_URL here too.

`--allow-all` (or MOCK_PDP_ALLOW_ALL=true) allows every check and grants every document: the
deliberate break, under which the access tests must fail.

Run: `python -I e2e/mock_pdp.py e2e/pdp_fixture.json [--port 7000] [--allow-all]`.
"""

import argparse
import json
import logging
import os
import sys
import threading
from collections.abc import Callable
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlsplit

logger = logging.getLogger("mock_pdp")

SHARE_ROLES = ("full_reader", "summary_reader")
ZERO_ID = "00000000-0000-4000-8000-000000000000"
SCOPE = {"organization_id": ZERO_ID, "project_id": ZERO_ID, "environment_id": ZERO_ID}
VIEW_ACTIONS = ("view_full", "view_masked", "view_name")

Share = tuple[str, str, str]


class UnrecordedError(LookupError):
    """The fixture has no answer for this request."""


class Replay:
    """The recorded states and the one the stand-in is in now."""

    def __init__(self, fixture: dict[str, Any], *, allow_all: bool) -> None:
        """Loads the states and starts at the seed."""
        self.states: dict[str, dict[str, Any]] = fixture["states"]
        self.by_shares = {
            frozenset(tuple(share) for share in state["shares"]): name
            for name, state in self.states.items()
        }
        self.allow_all = allow_all
        self.lock = threading.Lock()
        self.name = "seed"

    @property
    def state(self) -> dict[str, Any]:
        """The current state's recordings."""
        return self.states[self.name]

    def reset(self) -> None:
        """Back to the seed."""
        with self.lock:
            self.name = "seed"

    def decide(self, query: dict[str, Any]) -> bool:
        """One check, as `/allowed` takes it."""
        user = query["user"]["key"]
        resource = query["resource"]
        key = resource.get("key")
        if not key:
            raise UnrecordedError(f"a check without a resource key: {query}")
        if self.allow_all:
            return True
        try:
            return self.state["decisions"][user][f"{resource['type']}:{key}"][query["action"]]
        except KeyError as error:
            raise UnrecordedError(f"no recorded decision for {query}") from error

    def user_permissions(self, query: dict[str, Any]) -> dict[str, Any]:
        """`/user-permissions` for one persona's documents."""
        if query.get("resource_types") != ["document"]:
            raise UnrecordedError(f"only document permissions are recorded, not {query}")
        user = query["user"]["key"]
        recorded = self.state["user_permissions"].get(user)
        if recorded is None:
            raise UnrecordedError(f"no recorded permissions for {user}")
        if self.allow_all:
            recorded = self._everything(recorded)
        wanted = query.get("resources")
        return {k: v for k, v in recorded.items() if not wanted or k in wanted}

    def _everything(self, recorded: dict[str, Any]) -> dict[str, Any]:
        documents = {
            resource
            for row in self.state["decisions"].values()
            for resource in row
            if resource.startswith("document:")
        }
        sample = next(iter(recorded.values()), {"tenant": {"key": "default"}})
        return {
            resource: {
                "tenant": sample["tenant"],
                "resource": {"key": resource.partition(":")[2], "type": "document"},
                "permissions": [f"document:{action}" for action in VIEW_ACTIONS],
                "roles": [],
            }
            for resource in documents
        }

    def role_assignments(self, params: dict[str, list[str]]) -> list[dict[str, Any]]:
        """The documents' direct role assignments that match the query's filters."""
        filters = {
            name: params[name] for name in ("user", "role", "resource_instance") if name in params
        }
        matching = []
        for assignment in self.state["role_assignments"]:
            if all(assignment[name] in values for name, values in filters.items()):
                matching.append(_assignment_read(assignment))
        return matching

    def write(self, body: dict[str, Any], *, add: bool) -> dict[str, Any]:
        """Assigns or removes a share role, moving to the state that holds the result."""
        share: Share = (body["user"], body["role"], body["resource_instance"])
        if share[1] not in SHARE_ROLES:
            raise UnrecordedError(f"only share roles are written in the tests, not {body}")
        with self.lock:
            shares = {tuple(s) for s in self.state["shares"]}
            if add:
                shares.add(share)
            else:
                shares.discard(share)
            name = self.by_shares.get(frozenset(shares))
            if name is None:
                raise UnrecordedError(f"no recorded state holds the shares after {body}")
            self.name = name
        logger.info("state is now %s", name)
        return _assignment_read({"user": share[0], "role": share[1], "resource_instance": share[2]})


def _assignment_read(assignment: dict[str, Any]) -> dict[str, Any]:
    # The SDK's RoleAssignmentRead needs these IDs; the fixture keeps only the facts.
    return {
        **assignment,
        "tenant": "default",
        "id": ZERO_ID,
        "user_id": ZERO_ID,
        "role_id": ZERO_ID,
        "tenant_id": ZERO_ID,
        "organization_id": ZERO_ID,
        "project_id": ZERO_ID,
        "environment_id": ZERO_ID,
        "created_at": "2026-12-13T00:00:00Z",
    }


class Handler(BaseHTTPRequestHandler):
    """The routes the API calls, plus `POST /mock/reset` for the tests."""

    replay: Replay

    def do_GET(self) -> None:
        """Health, the API key's scope, and the role-assignment list."""
        url = urlsplit(self.path)
        if url.path in ("/healthy", "/ready"):
            self._send(HTTPStatus.OK, {"status": "ok"})
        elif url.path == "/v2/api-key/scope":
            self._send(HTTPStatus.OK, SCOPE)
        elif url.path == "/facts/role_assignments":
            self._answer(lambda: self.replay.role_assignments(parse_qs(url.query)))
        else:
            self._send(HTTPStatus.NOT_FOUND, {"detail": f"mock PDP has no GET {url.path}"})

    def do_POST(self) -> None:
        """Checks, permissions and role assignments."""
        body = self._body()
        replay = self.replay
        if self.path == "/allowed":
            self._answer(lambda: {"allow": replay.decide(body)})
        elif self.path == "/allowed/bulk":
            self._answer(lambda: {"allow": [{"allow": replay.decide(q)} for q in body]})
        elif self.path == "/user-permissions":
            self._answer(lambda: replay.user_permissions(body))
        elif self.path == "/facts/role_assignments":
            self._answer(lambda: replay.write(body, add=True))
        elif self.path == "/mock/reset":
            replay.reset()
            self._send(HTTPStatus.OK, {"state": "seed"})
        else:
            self._send(HTTPStatus.NOT_FOUND, {"detail": f"mock PDP has no POST {self.path}"})

    def do_DELETE(self) -> None:
        """Removing a role assignment."""
        body = self._body()
        if self.path == "/facts/role_assignments":

            def remove() -> None:
                self.replay.write(body, add=False)

            self._answer(remove)
        else:
            self._send(HTTPStatus.NOT_FOUND, {"detail": f"mock PDP has no DELETE {self.path}"})

    def _body(self) -> Any:  # noqa: ANN401 - JSON of any shape
        length = int(self.headers.get("Content-Length", "0"))
        return json.loads(self.rfile.read(length) or b"null")

    def _answer(self, produce: Callable[[], object]) -> None:
        try:
            payload = produce()
        except (UnrecordedError, KeyError, TypeError) as error:
            logger.error("unrecorded request: %s", error)
            self._send(HTTPStatus.INTERNAL_SERVER_ERROR, {"detail": str(error)})
            return
        if payload is None:
            self.send_response(HTTPStatus.NO_CONTENT)
            self.end_headers()
            return
        self._send(HTTPStatus.OK, payload)

    def _send(self, status: HTTPStatus, payload: object) -> None:
        data = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, format: str, *args: object) -> None:
        """Logs each request, so `docker compose logs pdp` shows what the API asked."""
        logger.info(format, *args)


def serve(fixture: Path, port: int, *, allow_all: bool) -> ThreadingHTTPServer:
    """A server for `fixture` on `port` (0 picks a free one), not yet serving."""
    Handler.replay = Replay(json.loads(fixture.read_text()), allow_all=allow_all)
    return ThreadingHTTPServer(("0.0.0.0", port), Handler)


def main() -> None:
    """Serves the fixture until stopped."""
    parser = argparse.ArgumentParser(description="Replays a recorded PDP")
    parser.add_argument("fixture", type=Path)
    parser.add_argument("--port", type=int, default=7000)
    parser.add_argument("--allow-all", action="store_true")
    args = parser.parse_args()
    allow_all = args.allow_all or os.environ.get("MOCK_PDP_ALLOW_ALL") == "true"
    logging.basicConfig(level=logging.INFO, stream=sys.stdout)
    server = serve(args.fixture, args.port, allow_all=allow_all)
    logger.info("mock PDP on port %d%s", args.port, " (allow-all)" if allow_all else "")
    server.serve_forever()


if __name__ == "__main__":
    main()
