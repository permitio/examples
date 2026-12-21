"""Helpers of the identity harness: policy data in Permit, a FastMCP server, and its callers."""

import asyncio
import os
import secrets
from collections.abc import AsyncGenerator
from contextlib import AsyncExitStack, asynccontextmanager
from dataclasses import dataclass, field
from typing import Any, Literal

import pytest
from fastmcp import Client, FastMCP
from fastmcp.client.transports import StreamableHttpTransport
from fastmcp.exceptions import McpError
from fastmcp.server.auth import AuthProvider
from fastmcp.utilities.tests import run_server_async
from permit import (
    ActionBlockEditable,
    AttributeBlockEditable,
    AttributeType,
    ConditionSetCreate,
    ConditionSetRuleCreate,
    ConditionSetRuleRemove,
    ConditionSetType,
    Permit,
    PermitConnectionError,
    ResourceCreate,
    RoleAssignmentCreate,
    RoleCreate,
    TenantCreate,
    UserCreate,
)
from permit.config import MultiTenancyConfig

from permit_fastmcp.middleware.config import Settings
from permit_fastmcp.middleware.middleware import PermitMcpMiddleware

DEFAULT_TENANT = "default"
SYNC_LIMIT_SECONDS = 120.0
UNAUTHORIZED = -32010


def permit_client(tenant: str = DEFAULT_TENANT) -> Permit:
    """A client of the live environment whose checks are made in ``tenant``."""
    api_key = os.environ.get("PERMIT_API_KEY")
    if not api_key:
        pytest.fail("PERMIT_API_KEY is not set: start this harness with harness/identity/run.sh")
    return Permit(
        token=api_key,
        api_url=os.environ.get("HARNESS_API_URL", "http://localhost:8000"),
        pdp=os.environ.get("HARNESS_PDP_URL", "http://localhost:7941"),
        api_timeout=60,
        pdp_timeout=10,
        multi_tenancy=MultiTenancyConfig(default_tenant=tenant),
    )


@dataclass(frozen=True)
class Policy:
    """One test's policy data. Every key starts with ``name``, which is also the server's name.

    The ``teller`` role may list the tools and call ``balance`` and ``refund``. The ``clerk`` role
    may list the tools and call ``balance``; only an attribute rule can let it call ``refund``.
    """

    permit: Permit
    undo: AsyncExitStack
    name: str

    def key(self, label: str) -> str:
        """The key of this test's own user, role or tenant called ``label``."""
        return f"{self.name}-{label}"

    async def create_schema(self) -> None:
        """Create the two resources and the two roles."""
        api = self.permit.api
        tools = f"{self.name}_tools"
        for resource in (
            ResourceCreate(
                key=self.name,
                name=self.name,
                actions={key: ActionBlockEditable(name=key) for key in ("balance", "refund")},
                attributes={"arg_amount": AttributeBlockEditable(type=AttributeType.number)},
            ),
            ResourceCreate(key=tools, name=tools, actions={"list": ActionBlockEditable()}),
        ):
            await api.resources.create(resource)
            self.undo.push_async_callback(api.resources.delete, resource.key)
        clerk = [f"{tools}:list", f"{self.name}:balance"]
        for label, permissions in (("clerk", clerk), ("teller", [*clerk, f"{self.name}:refund"])):
            role = self.key(label)
            await api.roles.create(RoleCreate(key=role, name=role, permissions=permissions))
            self.undo.push_async_callback(api.roles.delete, role)

    async def add_tenant(self, label: str) -> str:
        """Create a tenant, and return its key."""
        key = self.key(label)
        await self.permit.api.tenants.create(TenantCreate(key=key, name=key))
        self.undo.push_async_callback(self.permit.api.tenants.delete, key)
        return key

    async def add_user(self, user: str, role: str, tenant: str = DEFAULT_TENANT) -> str:
        """Create the user with one role, and return their key once the PDP knows both."""
        api = self.permit.api
        await api.users.create(UserCreate(key=user))
        self.undo.push_async_callback(api.users.delete, user)
        await api.users.assign_role(
            RoleAssignmentCreate(user=user, role=self.key(role), tenant=tenant)
        )
        await self.wait_until_allowed(user, "list", {"type": f"{self.name}_tools"}, tenant)
        await self.wait_until_allowed(user, "balance", {"type": self.name}, tenant)
        if role == "teller":
            await self.wait_until_allowed(user, "refund", {"type": self.name}, tenant)
        return user

    async def allow_clerks_to_refund(
        self, operator: Literal["less-than-equals", "greater-than"], amount: int
    ) -> None:
        """Add the attribute rule: clerks may call refund when its ``amount`` meets this."""
        api = self.permit.api
        refunds = self.key("some-refunds")
        await api.condition_sets.create(
            ConditionSetCreate(
                key=refunds,
                name=refunds,
                type=ConditionSetType.resourceset,
                resource_id=self.name,
                conditions={"allOf": [{"allOf": [{"resource.arg_amount": {operator: amount}}]}]},
            )
        )
        self.undo.push_async_callback(api.condition_sets.delete, refunds)
        rule = {
            # The user set Permit keeps for every role.
            "user_set": f"__autogen_{self.key('clerk')}",
            "permission": f"{self.name}:refund",
            "resource_set": refunds,
        }
        await api.condition_set_rules.create(ConditionSetRuleCreate(**rule))
        self.undo.push_async_callback(
            api.condition_set_rules.delete, ConditionSetRuleRemove(**rule)
        )

    async def wait_until_allowed(
        self, user: str, action: str, resource: dict[str, Any], tenant: str = DEFAULT_TENANT
    ) -> None:
        """Wait until the PDP allows this. A refusal proves nothing before the PDP is in sync."""
        last_error: Exception | None = None
        try:
            async with asyncio.timeout(SYNC_LIMIT_SECONDS):
                while True:
                    try:
                        if await self.permit.check(user, action, {**resource, "tenant": tenant}):
                            return
                    except PermitConnectionError as error:
                        last_error = error
                    await asyncio.sleep(1)
        except TimeoutError:
            pytest.fail(
                f"after {SYNC_LIMIT_SECONDS:.0f} s the PDP still refuses {user} {action} on "
                f"{resource} in tenant {tenant} (last error: {last_error})"
            )


@asynccontextmanager
async def new_policy() -> AsyncGenerator[Policy]:
    """Create a policy under a fresh name, and delete all of it at the end, last part first."""
    async with permit_client() as permit, AsyncExitStack() as undo:
        policy = Policy(permit, undo, f"idmw_{secrets.token_hex(4)}")
        await policy.create_schema()
        yield policy


@dataclass(frozen=True)
class Caller:
    """What a client sends to prove who it is, and the MCP protocol it speaks."""

    token: str | None = None
    headers: dict[str, str] = field(default_factory=dict)
    mode: Literal["auto", "legacy"] = "auto"


@dataclass(frozen=True)
class Server:
    """A running server, and the tools that really ran on it."""

    url: str
    ran: list[str]

    def client(self, caller: Caller) -> Client[StreamableHttpTransport]:
        """A client that isn't connected yet."""
        transport = StreamableHttpTransport(self.url, headers=caller.headers, auth=caller.token)
        return Client(transport, mode=caller.mode)

    async def call(
        self, caller: Caller, tool: str = "refund", arguments: dict[str, Any] | None = None
    ) -> None:
        """Call a tool, and check that it ran."""
        self.ran.clear()
        async with self.client(caller) as client:
            await client.call_tool(tool, arguments or {})
        assert self.ran == [tool]

    async def refusal(
        self, caller: Caller, tool: str = "refund", arguments: dict[str, Any] | None = None
    ) -> str:
        """Call a tool, check that it is refused and didn't run, and return the reason."""
        self.ran.clear()
        async with self.client(caller) as client:
            with pytest.raises(McpError) as refused:
                await client.call_tool(tool, arguments or {})
        error = refused.value.error
        assert (error.code, error.message) == (UNAUTHORIZED, "Unauthorized")
        assert self.ran == []
        return str(error.data)


@asynccontextmanager
async def serve(
    settings: Settings, auth: AuthProvider | None = None, tenant: str = DEFAULT_TENANT
) -> AsyncGenerator[Server]:
    """Run a FastMCP server with the middleware on a real port."""
    ran: list[str] = []
    async with permit_client(tenant) as permit:
        middleware = PermitMcpMiddleware(permit, settings=settings)
        mcp = FastMCP("identity harness", auth=auth, middleware=[middleware])

        @mcp.tool
        def balance() -> str:
            ran.append("balance")
            return "ok"

        @mcp.tool
        def refund(amount: int = 0, tenant: str = "") -> str:
            ran.append("refund")
            return f"{amount} {tenant}"

        async with run_server_async(mcp) as url:
            yield Server(url, ran)
