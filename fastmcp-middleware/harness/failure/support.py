"""What the tests need: a PDP container, throwaway policy data, and running servers."""

import asyncio
import datetime
import os
import secrets
import subprocess
import time
from collections.abc import AsyncGenerator, Generator, Mapping, Sequence
from contextlib import AsyncExitStack, asynccontextmanager, contextmanager
from dataclasses import dataclass, field
from pathlib import Path

import httpx2
import jwt
from fastmcp import Client
from fastmcp.client.transports import StreamableHttpTransport
from fastmcp.utilities.http import find_available_port
from permit import (
    ActionBlockEditable,
    Permit,
    PermitConnectionError,
    ResourceCreate,
    RoleAssignmentCreate,
    RoleCreate,
    UserCreate,
)

# Only a local Permit: the harness writes to and deletes from the environment of its API key.
API_URL = "http://localhost:8000"
API_URL_IN_DOCKER = "http://host.docker.internal:8000"
# The local backend gives PDPs hostnames that resolve on this network only.
DOCKER_NETWORK = "permit-local"
PDP_IMAGE = "permitio/pdp-v2:0.9.17"

START_SECONDS = 90
SYNC_SECONDS = 120

# The resources of each test, as suffixes of its MCP server name, and their actions.
RESOURCES = {
    "": ("whoami", "erase", "greet", "greet-jwt", "conditional-greet"),
    "_tools": ("list",),
    "_admin": ("reset",),
}


def child_environment(extra: Mapping[str, str]) -> dict[str, str]:
    """The variables a child process gets: none of the caller's PERMIT_* or PYTHONPATH."""
    return {"PATH": os.environ["PATH"], "HOME": os.environ["HOME"], **extra}


@dataclass(frozen=True)
class Pdp:
    """A PDP container that the tests can crash or freeze."""

    name: str
    port: int
    api_key: str = field(repr=False)

    @property
    def url(self) -> str:
        """The address on this machine."""
        return f"http://127.0.0.1:{self.port}"

    @contextmanager
    def running(self) -> Generator[None]:
        """Create the container, and remove it at the end."""
        options = [
            *("--name", self.name),
            *("--network", DOCKER_NETWORK),
            *("--add-host", "host.docker.internal:host-gateway"),
            *("--publish", f"127.0.0.1:{self.port}:7000"),
            # Without a value, docker takes it from the environment, so the key isn't in `ps`.
            *("--env", "PDP_API_KEY"),
            *("--env", f"PDP_CONTROL_PLANE={API_URL_IN_DOCKER}"),
        ]
        try:
            self._docker("run", "--detach", *options, PDP_IMAGE)
            self._wait_until_healthy()
            yield
        finally:
            self._docker("container", "rm", "--force", self.name)

    @contextmanager
    def crashed(self) -> Generator[None]:
        """Kill the PDP, so connections are refused, and start it again at the end."""
        self._docker("kill", self.name)
        try:
            yield
        finally:
            self._docker("start", self.name)
            self._wait_until_healthy()

    @contextmanager
    def frozen(self) -> Generator[None]:
        """Pause the PDP, so connections open but nothing answers, and resume it at the end."""
        self._docker("pause", self.name)
        try:
            yield
        finally:
            self._docker("unpause", self.name)
            self._wait_until_healthy()

    def _docker(self, *arguments: str) -> None:
        environment = {**os.environ, "PDP_API_KEY": self.api_key}
        result = subprocess.run(
            ["docker", *arguments], env=environment, capture_output=True, text=True, check=False
        )
        if result.returncode:
            msg = f"docker {arguments[0]} failed for {self.name}: {result.stderr.strip()}"
            raise RuntimeError(msg)

    def _wait_until_healthy(self) -> None:
        deadline = time.monotonic() + START_SECONDS
        while time.monotonic() < deadline:
            try:
                if httpx2.get(f"{self.url}/healthy", timeout=2).status_code == httpx2.codes.OK:
                    return
            except httpx2.TransportError:
                pass
            time.sleep(1)
        msg = f"{self.name} isn't healthy after {START_SECONDS} s. Is the local Permit stack up?"
        raise TimeoutError(msg)


@dataclass(frozen=True)
class Policy:
    """One test's own resources, roles and users, all named after its MCP server name."""

    server_name: str
    grants: Mapping[str, Sequence[str]]
    permit: Permit = field(repr=False)

    def user(self, name: str) -> str:
        """The user key of a short name such as `alice`."""
        # A hyphen, because the user's role has this key too and can't share one with a resource.
        return f"{self.server_name}-{name}"

    async def wait_until_synced(self) -> None:
        """Wait until the PDP allows everything the policy grants."""
        async with asyncio.timeout(SYNC_SECONDS):
            while True:
                if await self._is_synced():
                    return
                await asyncio.sleep(1)

    async def _is_synced(self) -> bool:
        try:
            for name, permissions in self.grants.items():
                for permission in permissions:
                    suffix, action = permission.split(":")
                    resource = f"{self.server_name}{suffix}"
                    if not await self.permit.check(self.user(name), action, resource):
                        return False
        except PermitConnectionError:
            return False
        return True


@asynccontextmanager
async def temporary_policy(
    permit: Permit, grants: Mapping[str, Sequence[str]]
) -> AsyncGenerator[Policy]:
    """Create a policy, wait for the PDP to have it, and delete it at the end.

    Args:
        permit: The client of the environment to write to.
        grants: Each user's permissions, as `<resource suffix>:<action>`. `:whoami` is a tool,
            `_tools:list` the list of tools.

    Yields:
        The policy.
    """
    policy = Policy(f"fastmcp_mw_{secrets.token_hex(4)}", grants, permit)
    server_name = policy.server_name
    # The exit stack deletes in reverse order, and goes on when one deletion fails.
    async with AsyncExitStack() as cleanup:
        for suffix, actions in RESOURCES.items():
            key = f"{server_name}{suffix}"
            blocks = {action: ActionBlockEditable() for action in actions}
            await permit.api.resources.create(ResourceCreate(key=key, name=key, actions=blocks))
            cleanup.push_async_callback(permit.api.resources.delete, key)
        for name, permissions in grants.items():
            # The user's role has the user's key.
            key = policy.user(name)
            granted = [f"{server_name}{permission}" for permission in permissions]
            await permit.api.roles.create(RoleCreate(key=key, name=key, permissions=granted))
            cleanup.push_async_callback(permit.api.roles.delete, key)
            await permit.api.users.create(UserCreate(key=key))
            cleanup.push_async_callback(permit.api.users.delete, key)
            await permit.api.users.assign_role(
                RoleAssignmentCreate(user=key, role=key, tenant="default")
            )
        await policy.wait_until_synced()
        yield policy


@dataclass(frozen=True)
class ServerSettings:
    """What a server process is started with."""

    server_name: str
    pdp_url: str
    api_key: str = field(repr=False)
    jwt_secret: str = field(repr=False, default_factory=lambda: secrets.token_hex(32))

    def environment(self, **extra: str) -> dict[str, str]:
        """The server's environment variables."""
        return child_environment(
            {
                "DEMO_JWT_SECRET": self.jwt_secret,
                "PERMIT_MCP_PERMIT_API_KEY": self.api_key,
                "PERMIT_MCP_PERMIT_PDP_URL": self.pdp_url,
                "PERMIT_MCP_MCP_SERVER_NAME": self.server_name,
                **extra,
            }
        )


@dataclass(frozen=True)
class HttpServer:
    """A server process that listens on a port of this machine."""

    url: str
    log: Path
    settings: ServerSettings

    def client(self, user: str, mode: str = "auto") -> Client[StreamableHttpTransport]:
        """A client with its own session, signed in as the user."""
        expires = datetime.datetime.now(datetime.UTC) + datetime.timedelta(minutes=10)
        token = jwt.encode({"sub": user, "exp": expires}, self.settings.jwt_secret, "HS256")
        return self.client_with_token(token, mode)

    def client_with_token(self, token: str, mode: str = "auto") -> Client[StreamableHttpTransport]:
        """A client with its own session, that sends this token."""
        return Client(StreamableHttpTransport(self.url, auth=token), mode=mode, timeout=30)


@contextmanager
def http_server(
    command: Sequence[str], settings: ServerSettings, directory: Path
) -> Generator[HttpServer]:
    """Run a server until the block ends.

    Args:
        command: The command to run. `{port}` in it is replaced with a free port.
        settings: The server's settings.
        directory: The working directory, where the server's log goes too.

    Yields:
        The server, once it accepts connections.
    """
    port = find_available_port()
    arguments = [argument.replace("{port}", str(port)) for argument in command]
    log = directory / "server.log"
    with (
        log.open("w") as output,
        subprocess.Popen(
            arguments, env=settings.environment(), cwd=directory, stdout=output, stderr=output
        ) as process,
    ):
        try:
            _wait_for_server(process, port, log)
            yield HttpServer(f"http://127.0.0.1:{port}/mcp", log, settings)
        finally:
            process.terminate()
            try:
                process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                process.kill()


def _wait_for_server(process: subprocess.Popen[bytes], port: int, log: Path) -> None:
    deadline = time.monotonic() + START_SECONDS
    while time.monotonic() < deadline:
        if process.poll() is not None:
            msg = f"the server exited with code {process.returncode}, see {log}"
            raise RuntimeError(msg)
        try:
            # Any answer will do: without a token it is 401.
            httpx2.get(f"http://127.0.0.1:{port}/mcp", timeout=2)
        except httpx2.TransportError:
            time.sleep(0.2)
        else:
            return
    msg = f"the server doesn't answer after {START_SECONDS} s, see {log}"
    raise TimeoutError(msg)
