"""A stand-in for the Permit PDP, for the browser test only. Standard library, no Permit key.

It answers the PDP routes the API calls from `pdp_fixture.json`: each demo user's grants (roles,
permissions and the resource's attributes, in the `default` tenant), taken from the real PDP's
`/user-permissions` answers for this example's policy (a `member` of a department is a `reader` of
that department's documents). Any other route gets 404, so a change
that calls the PDP in a new way fails the test instead of passing on a guess.

Run: `python -I e2e/mock_pdp.py e2e/pdp_fixture.json [port]`.
"""

import json
import logging
import sys
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, ClassVar

logger = logging.getLogger("mock_pdp")

# user key -> "<type>:<instance key>" -> {"attributes", "permissions", "roles"}
Grants = dict[str, dict[str, dict[str, Any]]]
TENANT = "default"


def pdp_entry(resource: str, grant: dict[str, Any]) -> dict[str, Any]:
    """One `/user-permissions` entry in the real PDP's shape, from a fixture grant."""
    resource_type, _, key = resource.partition(":")
    return {
        "tenant": {"key": TENANT},
        "resource": {"key": key, "type": resource_type, "attributes": grant["attributes"]},
        "permissions": grant["permissions"],
        "roles": grant["roles"],
    }


def user_permissions(grants: Grants, body: dict[str, Any]) -> dict[str, Any]:
    """The `/user-permissions` answer: the user's grants, only on `resource_types` if given."""
    types = body.get("resource_types")
    return {
        resource: pdp_entry(resource, grant)
        for resource, grant in grants.get(body["user"]["key"], {}).items()
        if not types or resource.partition(":")[0] in types
    }


def allowed(grants: Grants, body: dict[str, Any]) -> bool:
    """The `/allowed` decision: whether the user's grant on that instance has the action."""
    resource = body["resource"]
    key = resource.get("key")
    if not key:
        return False
    entry = grants.get(body["user"]["key"], {}).get(f"{resource['type']}:{key}")
    return entry is not None and f"{resource['type']}:{body['action']}" in entry["permissions"]


class Handler(BaseHTTPRequestHandler):
    """Routes the PDP's health, `/allowed`, `/allowed/bulk` and `/user-permissions`."""

    grants: ClassVar[Grants] = {}

    def do_GET(self) -> None:
        """Health: `/healthy` and `/ready`, as the real PDP serves them."""
        if self.path in ("/healthy", "/ready"):
            self._send(HTTPStatus.OK, {"status": "ok"})
        else:
            self._send(HTTPStatus.NOT_FOUND, {"detail": f"mock PDP has no GET {self.path}"})

    def do_POST(self) -> None:
        """Decisions, from the fixture."""
        length = int(self.headers.get("Content-Length", "0"))
        body = json.loads(self.rfile.read(length) or b"{}")
        if self.path == "/user-permissions":
            self._send(HTTPStatus.OK, user_permissions(self.grants, body))
        elif self.path == "/allowed":
            self._send(HTTPStatus.OK, {"allow": allowed(self.grants, body)})
        elif self.path == "/allowed/bulk":
            checks = body if isinstance(body, list) else body.get("checks", [])
            decisions = [{"allow": allowed(self.grants, check)} for check in checks]
            self._send(HTTPStatus.OK, {"allow": decisions})
        else:
            self._send(HTTPStatus.NOT_FOUND, {"detail": f"mock PDP has no POST {self.path}"})

    def _send(self, status: HTTPStatus, payload: object) -> None:
        data = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, format: str, *args: object) -> None:
        """Logs each request to stdout, so `docker compose logs pdp` shows what the API asked."""
        logger.info(format, *args)


def main() -> None:
    """Serves the fixture given as the first argument on the port given second (7000)."""
    logging.basicConfig(level=logging.INFO, stream=sys.stdout)
    Handler.grants = json.loads(Path(sys.argv[1]).read_text())
    port = int(sys.argv[2]) if len(sys.argv) > 2 else 7000
    # The container's address: Compose publishes the port on 127.0.0.1 only.
    server = ThreadingHTTPServer(("0.0.0.0", port), Handler)  # noqa: S104
    logger.info("mock PDP for %d users on port %d", len(Handler.grants), port)
    server.serve_forever()


if __name__ == "__main__":
    main()
