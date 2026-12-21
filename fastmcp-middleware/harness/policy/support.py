import asyncio
import secrets
from collections.abc import AsyncGenerator, Awaitable, Callable
from contextlib import asynccontextmanager
from typing import Any, NamedTuple

from fastmcp import Client, FastMCP
from fastmcp.exceptions import McpError
from fastmcp.server.auth.providers.jwt import StaticTokenVerifier
from permit import Permit
from permit.api.models import (
    ActionBlockEditable,
    ResourceCreate,
    RoleAssignmentCreate,
    RoleAssignmentRemove,
    RoleCreate,
    UserCreate,
)
from permit.exceptions import PermitError

from harness.serving import http_url
from permit_fastmcp.middleware.config import Settings
from permit_fastmcp.middleware.middleware import PermitMcpMiddleware

DENIED = "denied by policy"
TENANT = "default"
SYNC_SECONDS = 120

# Permissions, as what follows the server's name in Permit: a resource suffix and an action.
LIST_TOOLS = "_tools:list"
LIST_RESOURCES = "_resources:list"
READ_RESOURCES = "_resources:read"
LIST_PROMPTS = "_prompts:list"
READ_PROMPTS = "_prompts:read"
COMPLETE = "_completion:complete"

# The action keys are written out, so that the harness doesn't trust the library's mapping.
TOOL_ACTIONS = {
    "read_file": "read_file",
    "delete_file": "delete_file",
    "my_tool": "my_tool",
    "my-tool": "my-tool",
    "my.tool": "my_x2E_tool",
}
_ACTIONS = {
    "": list(TOOL_ACTIONS.values()),
    "_tools": ["list"],
    "_resources": ["list", "read"],
    "_prompts": ["list", "read"],
    "_completion": ["complete"],
}


def call(tool: str) -> str:
    """The permission to call a tool."""
    return f":{TOOL_ACTIONS[tool]}"


async def eventually(condition: Callable[[], Awaitable[bool]], what: str) -> None:
    """Wait for a policy change to reach the PDP, which gets it a few seconds later."""
    last_error = None
    deadline = asyncio.get_running_loop().time() + SYNC_SECONDS
    while asyncio.get_running_loop().time() < deadline:
        try:
            if await condition():
                return
            last_error = None
        except PermitError as error:  # The PDP is still starting.
            last_error = error
        await asyncio.sleep(1)
    msg = f"not within {SYNC_SECONDS} seconds: {what} (see `docker logs fastmcp-mw-policy-pdp`)"
    raise AssertionError(msg) from last_error


async def refusal(request: Awaitable[Any]) -> str | None:
    """Why the server refused a request, or None if it answered it."""
    try:
        await request
    except McpError as failure:
        error = failure.error
    else:
        return None
    assert (error.code, error.message) == (-32010, "Unauthorized")
    return error.data


async def may_call(client: Client, tool: str) -> bool:
    """Call a tool: whether it ran. Any refusal but the policy's fails the test."""
    reason = await refusal(client.call_tool(tool))
    assert reason in (None, DENIED)
    return reason is None


class Policy:
    """One test's resources, roles and users in Permit, under a server name of its own."""

    def __init__(self, permit: Permit):
        self.permit = permit
        self.server = f"mw_{secrets.token_hex(4)}"
        self._undo: list[tuple[Callable[[str], Awaitable[None]], str]] = []

    async def create_resources(self) -> None:
        for suffix, actions in _ACTIONS.items():
            key = f"{self.server}{suffix}"
            await self.permit.api.resources.create(
                ResourceCreate(
                    key=key, name=key, actions={name: ActionBlockEditable() for name in actions}
                )
            )
            self._undo.append((self.permit.api.resources.delete, key))

    async def role(self, name: str, *permissions: str) -> str:
        """Create a role with these permissions, and return its key."""
        # A hyphen, because Permit refuses a role key that is also a resource key.
        key = f"{self.server}-{name}"
        await self.permit.api.roles.create(
            RoleCreate(key=key, name=key, permissions=self.keys(*permissions))
        )
        self._undo.append((self.permit.api.roles.delete, key))
        return key

    async def user(self, name: str, *permissions: str) -> str:
        """Create a user whose role has these permissions, and wait until the PDP knows.

        Returns the user's key. The role's key is the same.
        """
        key = await self.role(name, *permissions)
        await self.permit.api.users.create(UserCreate(key=key))
        self._undo.append((self.permit.api.users.delete, key))
        await self.assign(key, key)

        async def synced() -> bool:
            for permission in self.keys(*permissions):
                resource, action = permission.split(":")
                if not await self.permit.check(key, action, resource):
                    return False
            return True

        await eventually(synced, f"the PDP allows {key} all of {permissions}")
        return key

    async def assign(self, user: str, role: str) -> None:
        await self.permit.api.role_assignments.assign(
            RoleAssignmentCreate(user=user, role=role, tenant=TENANT)
        )

    async def unassign(self, user: str, role: str) -> None:
        await self.permit.api.role_assignments.unassign(
            RoleAssignmentRemove(user=user, role=role, tenant=TENANT)
        )

    def keys(self, *permissions: str) -> list[str]:
        """The permissions' full keys in Permit."""
        return [f"{self.server}{permission}" for permission in permissions]

    async def remove(self) -> None:
        """Delete everything the test made, newest first. One failure doesn't stop the rest."""
        errors = []
        for delete, key in reversed(self._undo):
            try:
                await delete(key)
            except PermitError as error:
                error.add_note(f"while deleting {key}")
                errors.append(error)
        if errors:
            msg = "policy data was left in Permit"
            raise ExceptionGroup(msg, errors)


class Server(NamedTuple):
    """A running MCP server, and the names of the tools that ran on it."""

    url: str
    ran: list[str]

    def client(self, user: str, mode: str = "auto") -> Client:
        """A client signed in as this user. The user's key is also the bearer token."""
        return Client(self.url, auth=user, mode=mode)


@asynccontextmanager
async def serve(policy: Policy, *users: str) -> AsyncGenerator[Server]:
    """Run a FastMCP server with the middleware on a local port, for these users."""
    middleware = PermitMcpMiddleware(
        policy.permit, settings=Settings(mcp_server_name=policy.server)
    )
    verifier = StaticTokenVerifier({user: {"client_id": "harness", "sub": user} for user in users})
    mcp = FastMCP("harness", auth=verifier, middleware=[middleware])
    ran: list[str] = []

    def add_tool(name: str) -> None:
        @mcp.tool(name=name)
        def tool() -> str:
            ran.append(name)
            return f"{name} ran"

    for name in TOOL_ACTIONS:
        add_tool(name)

    @mcp.resource("data://report")
    def report() -> str:
        return "the report"

    @mcp.resource("data://reports/{year}")
    def yearly_report(year: str) -> str:
        return f"the {year} report"

    @mcp.prompt
    def summarize(year: str = "2025") -> str:
        return f"Summarize the {year} report"

    @mcp.completion
    def years(ref: object, argument: object, context: object) -> list[str]:
        return ["2024", "2025"]

    async with http_url(mcp) as url:
        yield Server(url, ran)
