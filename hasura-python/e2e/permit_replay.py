"""A stand-in for the Permit PDP and API, for the end-to-end test only (`e2e/compose.yml`).

It replays `permit_exchanges.json`: every request the app and the setup sent to a real PDP and to
Permit's API in a recorded run, with the answer each one got. A request is matched on its method,
path and JSON body. A request with no recorded match gets a 404 that names it, so a changed check
or write fails the test. Like the PDP, it rejects a request whose bearer token is not
`PDP_API_KEY`.

`record` mode sits between the services and a real PDP and API, and writes the fixture: paths that
start with `/v1/` or `/v2/` go to `UPSTREAM_API_URL`, everything else to `UPSTREAM_PDP_URL`. When
the same request is sent more than once (setup asks the PDP until it has the policy), the last
answer is kept. The README's "End-to-end test" section shows how to record.

It uses only the standard library, so it runs in a plain Python image.

    PDP_API_KEY=<any value> python e2e/permit_replay.py
    UPSTREAM_PDP_URL=http://pdp:7000 UPSTREAM_API_URL=... python e2e/permit_replay.py record
"""

import json
import os
import sys
import threading
import urllib.error
import urllib.request
from collections.abc import Callable
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

FIXTURE = Path(os.environ.get("FIXTURE", Path(__file__).with_name("permit_exchanges.json")))
PORT = 7000
API_PREFIXES = ("/v1/", "/v2/")
# Not forwarded in record mode: the proxy sets them itself.
HOP_HEADERS = {"host", "content-length", "connection", "accept-encoding"}
FIXTURE_COMMENT = (
    "Requests the app and setup_example.py sent to a real PDP (permitio/pdp-v2) and Permit API "
    "while e2e/test_e2e.py ran, with each answer. Recorded by `permit_replay.py record`; "
    "replayed by `permit_replay.py` in CI."
)

type Exchange = dict[str, Any]
# Answers one request: (method, path, headers, raw body) -> (status, body).
type Answer = Callable[[str, str, dict[str, str], bytes], tuple[int, object]]


def parse_body(raw: bytes) -> object:
    """The body as JSON when it is JSON, as text otherwise, or None when empty."""
    if not raw:
        return None
    text = raw.decode("utf-8")
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        return text


def match_key(method: str, path: str, body: object) -> str:
    """What a request is matched on: method, path with query, and the body in canonical form."""
    return f"{method} {path} {json.dumps(body, sort_keys=True)}"


def load_exchanges(path: Path) -> dict[str, Exchange]:
    """The recorded exchanges of a fixture file, by match key."""
    data = json.loads(path.read_text(encoding="utf-8"))
    return {
        match_key(e["request"]["method"], e["request"]["path"], e["request"]["body"]): e
        for e in data["exchanges"]
    }


def save_exchanges(path: Path, exchanges: dict[str, Exchange]) -> None:
    """Writes the fixture file in one step, so a stopped recorder never leaves half a file."""
    data = {"comment": FIXTURE_COMMENT, "exchanges": list(exchanges.values())}
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    temporary.replace(path)


def forward(base_url: str, method: str, path: str, headers: dict[str, str], raw: bytes) -> Exchange:
    """Sends one request upstream and returns its exchange, error answers included."""
    request = urllib.request.Request(  # noqa: S310 (the upstream URLs come from the recorder's own settings)
        base_url.rstrip("/") + path, data=raw or None, headers=headers, method=method
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:  # noqa: S310
            status, body = response.status, response.read()
    except urllib.error.HTTPError as error:
        status, body = error.code, error.read()
    return {
        "request": {"method": method, "path": path, "body": parse_body(raw)},
        "response": {"status": status, "body": parse_body(body)},
    }


def make_handler(api_key: str | None, answer: Answer) -> type[BaseHTTPRequestHandler]:
    """A handler that passes requests to `answer`: only those carrying `api_key`, unless None."""

    class PermitReplayHandler(BaseHTTPRequestHandler):
        def _send(self, status: int, body: object) -> None:
            is_text = isinstance(body, str)
            data = (body if is_text else json.dumps(body)).encode()
            self.send_response(status)
            if body is not None:
                self.send_header("Content-Type", "text/plain" if is_text else "application/json")
            self.send_header("Content-Length", str(len(data) if body is not None else 0))
            self.end_headers()
            if body is not None:
                self.wfile.write(data)

        def _handle(self) -> None:
            if self.command == "GET" and self.path in {"/healthy", "/ready"}:
                self._send(HTTPStatus.OK, {"status": "ok"})
                return
            if api_key is not None and self.headers.get("Authorization") != f"Bearer {api_key}":
                self._send(HTTPStatus.UNAUTHORIZED, {"detail": "wrong or missing API key"})
                return
            raw = self.rfile.read(int(self.headers.get("Content-Length") or 0))
            headers = {k: v for k, v in self.headers.items() if k.lower() not in HOP_HEADERS}
            status, body = answer(self.command, self.path, headers, raw)
            self._send(status, body)

        do_GET = do_POST = do_PUT = do_PATCH = do_DELETE = _handle

        def log_message(self, format: str, *args: object) -> None:
            print(f"permit replay: {format % args}", file=sys.stderr)

    return PermitReplayHandler


def replayer(exchanges: dict[str, Exchange]) -> Answer:
    """Answers each request from the recorded exchange with the same method, path and body."""

    def answer(method: str, path: str, _headers: dict[str, str], raw: bytes) -> tuple[int, object]:
        key = match_key(method, path, parse_body(raw))
        exchange = exchanges.get(key)
        if exchange is None:
            print(f"permit replay: no recorded exchange for {key}", file=sys.stderr)
            return HTTPStatus.NOT_FOUND, {"detail": f"no recorded exchange for {key}"}
        return exchange["response"]["status"], exchange["response"]["body"]

    return answer


def recorder(pdp_url: str, api_url: str, path: Path) -> Answer:
    """Forwards each request upstream, answers with the upstream answer and saves the exchange."""
    exchanges: dict[str, Exchange] = {}
    lock = threading.Lock()

    def answer(method: str, url: str, headers: dict[str, str], raw: bytes) -> tuple[int, object]:
        upstream = api_url if url.startswith(API_PREFIXES) else pdp_url
        exchange = forward(upstream, method, url, headers, raw)
        request = exchange["request"]
        with lock:
            exchanges[match_key(method, url, request["body"])] = exchange
            save_exchanges(path, exchanges)
        return exchange["response"]["status"], exchange["response"]["body"]

    return answer


def main(argv: list[str]) -> int:
    """Serves until stopped: replays the fixture, or records it with `record`."""
    if len(argv) > 1 and argv[1] == "record":
        pdp_url = os.environ.get("UPSTREAM_PDP_URL", "")
        api_url = os.environ.get("UPSTREAM_API_URL", "")
        if not pdp_url or not api_url:
            print("Set UPSTREAM_PDP_URL and UPSTREAM_API_URL to record.", file=sys.stderr)
            return 1
        # The real PDP and API check the key, so the recorder passes every request on.
        handler = make_handler(None, recorder(pdp_url, api_url, FIXTURE))
        mode = f"recording to {FIXTURE}"
    else:
        api_key = os.environ.get("PDP_API_KEY", "")
        if not api_key:
            print(
                "Set PDP_API_KEY: the stand-in accepts only requests that carry it.",
                file=sys.stderr,
            )
            return 1
        handler = make_handler(api_key, replayer(load_exchanges(FIXTURE)))
        mode = f"replaying {FIXTURE}"
    # All interfaces: it runs in a container, and the other services reach it as http://pdp:7000.
    server = ThreadingHTTPServer(("0.0.0.0", PORT), handler)  # noqa: S104
    print(f"permit replay listening on port {PORT}, {mode}", file=sys.stderr)
    server.serve_forever()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
