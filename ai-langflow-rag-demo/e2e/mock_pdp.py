"""A stand-in for the Permit PDP, for the browser test only (`e2e/compose.yml`).

It answers `/allowed` and `/allowed/bulk` from `pdp_decisions.json`: the `<action> <type>:<key>`
checks that `example/policy.py` allows each user. Like the PDP, it rejects a request whose bearer
token is not its `PDP_API_KEY`. With `MOCK_PDP_ALLOW_ALL=true` it allows every check, which CI
uses to prove that the browser test fails when the filter lets everything through. It uses only
the standard library, so it runs in a plain Python image.

    PDP_API_KEY=<any value> python e2e/mock_pdp.py [port]
"""

import json
import os
import sys
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

DECISIONS_FILE = Path(__file__).with_name('pdp_decisions.json')
DEFAULT_PORT = 7000


def load_allowed(path: Path = DECISIONS_FILE) -> dict[str, frozenset[str]]:
    """User key -> the `<action> <type>:<key>` checks the policy allows that user."""
    data = json.loads(path.read_text(encoding='utf-8'))
    return {user: frozenset(checks) for user, checks in data['allowed'].items()}


def decide(allowed: dict[str, frozenset[str]], query: dict[str, Any]) -> bool:
    """Whether the user of one `/allowed` query may do its action on its resource instance."""
    resource = query['resource']
    check = f'{query["action"]} {resource["type"]}:{resource.get("key", "")}'
    return check in allowed.get(query['user']['key'], frozenset())


def make_handler(
    allowed: dict[str, frozenset[str]], api_key: str, *, allow_all: bool = False
) -> type[BaseHTTPRequestHandler]:
    """A request handler that answers from `allowed` to requests that carry `api_key`."""

    def answer(query: dict[str, Any]) -> bool:
        return allow_all or decide(allowed, query)

    class MockPdpHandler(BaseHTTPRequestHandler):
        def _send_json(self, status: HTTPStatus, body: object) -> None:
            data = json.dumps(body).encode()
            self.send_response(status)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self) -> None:
            if self.path in {'/healthy', '/ready'}:
                self._send_json(HTTPStatus.OK, {'status': 'ok'})
            else:
                self._send_json(HTTPStatus.NOT_FOUND, {'detail': f'no route {self.path}'})

        def do_POST(self) -> None:
            if self.headers.get('Authorization') != f'Bearer {api_key}':
                self._send_json(HTTPStatus.UNAUTHORIZED, {'detail': 'wrong or missing API key'})
                return
            length = int(self.headers.get('Content-Length') or 0)
            body = json.loads(self.rfile.read(length) or b'null')
            if self.path == '/allowed':
                self._send_json(HTTPStatus.OK, {'allow': answer(body)})
            elif self.path == '/allowed/bulk':
                self._send_json(HTTPStatus.OK, {'allow': [{'allow': answer(q)} for q in body]})
            else:
                self._send_json(HTTPStatus.NOT_FOUND, {'detail': f'no route {self.path}'})

        def log_message(self, format: str, *args: object) -> None:
            print(f'mock PDP: {format % args}', file=sys.stderr)

    return MockPdpHandler


def main(argv: list[str]) -> int:
    """Serve until stopped."""
    api_key = os.environ.get('PDP_API_KEY', '')
    if not api_key:
        print('Set PDP_API_KEY: the mock PDP accepts only requests that carry it.', file=sys.stderr)
        return 1
    allow_all = os.environ.get('MOCK_PDP_ALLOW_ALL', '').lower() == 'true'
    port = int(argv[1]) if len(argv) > 1 else DEFAULT_PORT
    handler = make_handler(load_allowed(), api_key, allow_all=allow_all)
    # All interfaces: it runs in a container, and the other services reach it as http://pdp:7000.
    server = ThreadingHTTPServer(('0.0.0.0', port), handler)  # noqa: S104
    mode = 'allowing every check' if allow_all else 'answering from pdp_decisions.json'
    print(f'mock PDP listening on port {port}, {mode}', file=sys.stderr)
    server.serve_forever()
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
