"""A stand-in for Permit's PDP, for CI only.

CI has no Permit environment, so the browser test and the live walkthrough run the app against this
instead of `permitio/pdp-v2`. It answers `POST /allowed` from `pdp_policy.json`, which mirrors
`policy.py` (`tests/visual/test_mock_pdp.py` checks that), and `GET /healthy`.

Standard library only, so it runs in the app's pinned Python image:
`python mock_pdp.py pdp_policy.json [port]`.
"""

import json
import sys
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

Json = dict[str, Any]


def decide(policy: Json, user: str, action: str, resource: Json) -> bool:
    """Whether `user` may do `action` on `resource`: the role's grants, then the resource set."""
    if resource.get("type") != policy["resource"]:
        return False
    role = policy["users"].get(user)
    if role is None:
        return False
    if action in policy["roles"][role]:
        return True
    rule = policy["owned_and_checked"]
    attributes = resource.get("attributes") or {}
    return (
        action in rule["actions"]
        and role in rule["roles"]
        and attributes.get("owner") == user
        and attributes.get("checked") is True
    )


def make_handler(policy: Json) -> type[BaseHTTPRequestHandler]:
    """A request handler class that answers from `policy`."""

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            if self.path in ("/healthy", "/ready"):
                self._send(HTTPStatus.OK, {"status": "ok"})
            else:
                self._send(HTTPStatus.NOT_FOUND, {"detail": f"mock PDP: no GET {self.path}"})

        def do_POST(self) -> None:
            if self.path != "/allowed":
                self._send(HTTPStatus.NOT_FOUND, {"detail": f"mock PDP: no POST {self.path}"})
                return
            length = int(self.headers.get("Content-Length") or 0)
            body = json.loads(self.rfile.read(length))
            allow = decide(policy, body["user"]["key"], body["action"], body["resource"])
            self._send(HTTPStatus.OK, {"allow": allow})

        def _send(self, status: HTTPStatus, payload: Json) -> None:
            data = json.dumps(payload).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

    return Handler


def main() -> None:
    """Serves the mock on `0.0.0.0:<port>` (default 7000, the PDP's port) until stopped."""
    policy = json.loads(Path(sys.argv[1]).read_text())
    port = int(sys.argv[2]) if len(sys.argv) > 2 else 7000
    server = ThreadingHTTPServer(("0.0.0.0", port), make_handler(policy))  # noqa: S104 - a container's port
    print(f"mock PDP listening on :{port}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
