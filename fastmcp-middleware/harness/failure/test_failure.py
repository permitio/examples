"""How a real server behaves when its PDP fails, under load, over stdio and from the wheel."""

import asyncio
import secrets
import shutil
import subprocess
import sys
import time
import zipfile
from pathlib import Path
from typing import Any

import pytest
from fastmcp import Client
from fastmcp.client.transports import StdioTransport
from fastmcp.exceptions import McpError
from mcp_types import METHOD_NOT_FOUND, EmptyResult, Request

from harness.failure.support import (
    ServerSettings,
    child_environment,
    http_server,
    temporary_policy,
)

PACKAGE = Path(__file__).parents[2]
SERVER = str(Path(__file__).with_name("server.py"))
HTTP_SERVER = [sys.executable, SERVER, "{port}"]

DENIED = (-32010, "Unauthorized", "denied by policy")
UNAVAILABLE = (-32010, "Unauthorized", "authorization service unavailable")
NO_TOKEN = (-32010, "Unauthorized", "no verified access token")

WHOAMI = (":whoami", "_tools:list")
SESSIONS = 20
CALLS_PER_SESSION = 5


async def refusal(request):
    """The code, message and data of the JSON-RPC error that answers a request."""
    with pytest.raises(McpError) as caught:
        await request
    error = caught.value.error
    return error.code, error.message, error.data


async def test_a_crashed_pdp_refuses_requests_until_it_is_back(pdp, permit, mode, tmp_path):
    async with temporary_policy(permit, {"alice": WHOAMI}) as policy:
        settings = ServerSettings(policy.server_name, pdp.url, pdp.api_key)
        alice = policy.user("alice")
        with http_server(HTTP_SERVER, settings, tmp_path) as server:
            async with server.client(alice, mode) as client:
                assert (await client.call_tool("whoami")).data == alice
                with pdp.crashed():
                    assert await refusal(client.call_tool("whoami")) == UNAVAILABLE
                    assert await refusal(client.list_tools()) == UNAVAILABLE
                    # A new client can still connect, and is told why it can't do anything.
                    async with server.client(alice, mode) as late:
                        assert await refusal(late.call_tool("whoami")) == UNAVAILABLE
                await policy.wait_until_synced()
                assert (await client.call_tool("whoami")).data == alice
            assert "Permit could not be asked" in server.log.read_text()


async def test_a_frozen_pdp_refuses_requests_after_the_timeout(pdp, permit, tmp_path):
    async with temporary_policy(permit, {"alice": WHOAMI}) as policy:
        settings = ServerSettings(policy.server_name, pdp.url, pdp.api_key)
        with http_server(HTTP_SERVER, settings, tmp_path) as server:
            async with server.client(policy.user("alice")) as client:
                await client.call_tool("whoami")
                with pdp.frozen():
                    started = time.monotonic()
                    assert await refusal(client.call_tool("whoami")) == UNAVAILABLE
                    elapsed = time.monotonic() - started
                # server.py gives its Permit client a timeout of 3 seconds.
                assert 2.5 < elapsed < 10
                await client.call_tool("whoami")


async def test_a_wrong_api_key_refuses_requests_and_is_not_logged(pdp, permit, tmp_path):
    wrong_key = f"permit_key_{secrets.token_hex(32)}"
    async with temporary_policy(permit, {"alice": WHOAMI}) as policy:
        settings = ServerSettings(policy.server_name, pdp.url, wrong_key)
        with http_server(HTTP_SERVER, settings, tmp_path) as server:
            async with server.client(policy.user("alice")) as client:
                assert await refusal(client.call_tool("whoami")) == UNAVAILABLE
                assert await refusal(client.list_tools()) == UNAVAILABLE
            log = server.log.read_text()
    assert "unexpected status code: 40" in log
    assert wrong_key not in log


async def test_an_unknown_method_needs_a_grant_like_any_other(pdp, permit, mode, tmp_path):
    grants = {"alice": ("_tools:list",), "admin": ("_admin:reset",)}
    async with temporary_policy(permit, grants) as policy:
        settings = ServerSettings(policy.server_name, pdp.url, pdp.api_key)
        request = Request[dict[str, Any], str](method="admin/reset", params={})
        with http_server(HTTP_SERVER, settings, tmp_path) as server:
            async with server.client(policy.user("alice"), mode) as client:
                assert await refusal(client.session.send_request(request, EmptyResult)) == DENIED
            async with server.client(policy.user("admin"), mode) as client:
                code, *_ = await refusal(client.session.send_request(request, EmptyResult))
                assert code == METHOD_NOT_FOUND


async def test_concurrent_sessions_keep_their_own_user(pdp, permit, tmp_path):
    allowed = {"alice": "whoami", "bob": "erase"}
    grants = {name: (f":{tool}", "_tools:list") for name, tool in allowed.items()}
    all_connected = asyncio.Barrier(SESSIONS)

    async def session(server, name, user, mode):
        tool = allowed[name]
        other_tool = "erase" if tool == "whoami" else "whoami"
        async with server.client(user, mode) as client:
            await all_connected.wait()
            for _ in range(CALLS_PER_SESSION):
                assert [listed.name for listed in await client.list_tools()] == [tool]
                assert (await client.call_tool(tool)).data == user
                assert await refusal(client.call_tool(other_tool)) == DENIED

    async with temporary_policy(permit, grants) as policy:
        settings = ServerSettings(policy.server_name, pdp.url, pdp.api_key)
        with http_server(HTTP_SERVER, settings, tmp_path) as server:
            async with asyncio.timeout(120), asyncio.TaskGroup() as group:
                for index in range(SESSIONS):
                    name = "alice" if index % 2 else "bob"
                    mode = "auto" if index % 4 < 2 else "legacy"
                    group.create_task(session(server, name, policy.user(name), mode))


def stdio_client(settings, directory, mode, **variables):
    transport = StdioTransport(
        sys.executable,
        [SERVER],
        env=settings.environment(**variables),
        cwd=str(directory),
        keep_alive=False,
        log_file=directory / "server.log",
    )
    return Client(transport, mode=mode, timeout=30)


async def test_a_stdio_server_authorizes_its_fixed_user(pdp, permit, mode, tmp_path):
    async with temporary_policy(permit, {"alice": WHOAMI}) as policy:
        settings = ServerSettings(policy.server_name, pdp.url, pdp.api_key)
        identity = {
            "PERMIT_MCP_IDENTITY_MODE": "fixed",
            "PERMIT_MCP_IDENTITY_FIXED_VALUE": policy.user("alice"),
        }
        async with stdio_client(settings, tmp_path, mode, **identity) as client:
            assert [tool.name for tool in await client.list_tools()] == ["whoami"]
            assert (await client.call_tool("whoami")).data == "no token"
            assert await refusal(client.call_tool("erase")) == DENIED


async def test_a_stdio_server_in_token_mode_refuses_requests(tmp_path):
    # Nothing listens there: had Permit been asked, the answer would be UNAVAILABLE.
    settings = ServerSettings("fastmcp_mw_no_policy", "http://127.0.0.1:9", "unused")
    async with stdio_client(settings, tmp_path, "auto") as client:
        assert await refusal(client.call_tool("whoami")) == NO_TOKEN


def run(command, directory, **variables):
    """The output of a command, which must succeed."""
    result = subprocess.run(
        [str(part) for part in command],
        env=child_environment(variables),
        cwd=directory,
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0, result.stderr
    return result.stdout.strip()


@pytest.fixture
def wheel_environment(tmp_path):
    """The bin folder of a new venv that holds only the built wheel and its dependencies."""
    dist, venv = tmp_path / "dist", tmp_path / "venv"
    run(["uv", "build", "--wheel", "--out-dir", dist, PACKAGE], tmp_path)
    (wheel,) = dist.glob("*.whl")
    with zipfile.ZipFile(wheel) as archive:
        names = archive.namelist()
    assert "permit_fastmcp/py.typed" in names
    assert {name.split("/")[0].split("-")[0] for name in names} == {"permit_fastmcp"}
    python = venv / "bin" / "python"
    run(["uv", "venv", "--python", sys.executable, venv], tmp_path)
    # The folder's own rule in pyproject.toml, which uv doesn't read from here.
    install = ["uv", "pip", "install", "--python", python, "--exclude-newer", "7 days", wheel]
    run(install, tmp_path)
    return python.parent


async def test_the_installed_wheel_runs_the_example_server(
    pdp, permit, wheel_environment, tmp_path
):
    python = wheel_environment / "python"
    # A copy, so nothing can come from the checkout.
    example = shutil.copytree(PACKAGE / "example", tmp_path / "example")
    code = "import permit_fastmcp; print(permit_fastmcp.__file__)"
    module = Path(run([python, "-c", code], tmp_path))
    assert module.is_relative_to(wheel_environment.parent)

    # The CLI, because `python server.py` listens on port 8000, where the local Permit API is.
    command = [str(wheel_environment / "fastmcp"), "run", str(example / "server.py")]
    command += ["--transport", "http", "--port", "{port}", "--no-banner"]
    async with temporary_policy(permit, {"alice": (":greet", "_tools:list")}) as policy:
        settings = ServerSettings(policy.server_name, pdp.url, pdp.api_key)
        token = run(
            [python, example / "mint_token.py", policy.user("alice")],
            tmp_path,
            DEMO_JWT_SECRET=settings.jwt_secret,
        )
        with http_server(command, settings, tmp_path) as server:
            async with server.client_with_token(token) as client:
                assert [tool.name for tool in await client.list_tools()] == ["greet"]
                greeting = await client.call_tool("greet", {"name": "World"})
                assert greeting.data == "Hello, World!"
                assert await refusal(client.call_tool("greet-jwt")) == DENIED
