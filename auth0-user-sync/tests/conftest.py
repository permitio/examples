"""Fixtures: both APIs faked at the network, and a way to run the command."""

import threading
import time
from collections.abc import Callable, Iterator
from http.server import ThreadingHTTPServer
from pathlib import Path

import httpx
import pytest
from click.testing import CliRunner, Result

from sync_users import main
from tests.fakes import AUTH0_TOKEN, PERMIT_TOKEN, FakeAuth0, FakePermit, permit_handler

AUTH0_DOMAIN = "tenant.example.auth0.com"

RunScript = Callable[..., Result]


@pytest.fixture(autouse=True)
def auth0(monkeypatch: pytest.MonkeyPatch) -> FakeAuth0:
    """Answers the requests the Auth0 SDK sends (it uses httpx, the Permit SDK does not)."""
    fake = FakeAuth0()

    def handle(_: httpx.HTTPTransport, request: httpx.Request) -> httpx.Response:
        assert request.url.host == AUTH0_DOMAIN
        if request.url.path in fake.unreachable:
            msg = "Connection refused"
            raise httpx.ConnectError(msg)
        status, headers, body = fake.respond(str(request.url), request.headers.get("authorization"))
        return httpx.Response(status, headers=headers, json=body)

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", handle)
    return fake


@pytest.fixture(autouse=True)
def permit(monkeypatch: pytest.MonkeyPatch) -> Iterator[FakePermit]:
    """A Permit API on localhost, which the settings point to."""
    fake = FakePermit()
    server = ThreadingHTTPServer(("127.0.0.1", 0), permit_handler(fake))
    server.daemon_threads = True
    thread = threading.Thread(target=server.serve_forever, args=(0.01,), daemon=True)
    thread.start()
    monkeypatch.setenv("PERMIT_API_URL", f"http://127.0.0.1:{server.server_port}")
    yield fake
    server.shutdown()
    server.server_close()
    thread.join()


@pytest.fixture
def sleeps(monkeypatch: pytest.MonkeyPatch) -> list[float]:
    """The waits the Auth0 SDK asked for, none of which happens."""
    waits: list[float] = []
    monkeypatch.setattr(time, "sleep", waits.append)
    return waits


@pytest.fixture
def run(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> RunScript:
    """Runs the command with a CSV file of the given text, away from any real `.env`."""
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("PERMIT_SDK_TOKEN", PERMIT_TOKEN)
    monkeypatch.setenv("AUTH0_DOMAIN", AUTH0_DOMAIN)
    monkeypatch.setenv("AUTH0_MGMT_ACCESS_TOKEN", AUTH0_TOKEN)

    def run_script(csv_text: str, *options: str, answer: str = "") -> Result:
        csv_file = tmp_path / "users.csv"
        csv_file.write_text(csv_text, encoding="utf-8")
        arguments = ["--csv_file", str(csv_file), "--tenant_key", "default", *options]
        return CliRunner().invoke(main, arguments, input=answer)

    return run_script
