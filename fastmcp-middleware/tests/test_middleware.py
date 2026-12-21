import logging
import secrets
from collections.abc import Callable
from typing import Any, cast

import jwt
import pytest
from fastmcp import Client, FastMCP
from fastmcp.exceptions import AuthorizationError, McpError
from fastmcp.server.auth.providers.jwt import StaticTokenVerifier
from fastmcp.utilities.tests import asgi_client
from mcp_types import PromptReference
from permit import Permit

from permit_fastmcp.middleware.config import Settings
from permit_fastmcp.middleware.middleware import PermitMcpMiddleware

SECRET = secrets.token_hex(32)
FIXED = Settings(identity_mode="fixed")


class FakePermit:
    """Records each query, and answers it with a function of the action and the resource."""

    def __init__(self, allow: Callable[[str, dict[str, Any]], bool] = lambda *_: True):
        self.allow = allow
        self.checks = []

    async def check(self, user, action, resource):
        self.checks.append((user, action, resource))
        return self.allow(action, resource)

    async def bulk_check(self, checks):
        return [self.allow(check["action"], check["resource"]) for check in checks]


class BrokenPermit:
    async def check(self, *_):
        raise ConnectionError("http://internal-pdp:7766")

    bulk_check = check


def server(permit, settings=FIXED, auth=None, **options):
    middleware = PermitMcpMiddleware(cast(Permit, permit), settings=settings, **options)
    mcp = FastMCP("test", middleware=[middleware], auth=auth)

    @mcp.tool
    def my_tool(number: int = 0) -> str:
        return "ok"

    @mcp.tool(name="my.tool")
    def dotted() -> str:
        return "ok"

    @mcp.resource("data://a")
    def data() -> str:
        return "A"

    @mcp.resource("data://{key}/b")
    def template(key: str) -> str:
        return key

    @mcp.prompt
    def ask(topic: str = "x") -> str:
        return topic

    return mcp


REQUESTS = {
    "tools/list": lambda c: c.list_tools(),
    "tools/call": lambda c: c.call_tool("my_tool"),
    "resources/list": lambda c: c.list_resources(),
    "resources/templates/list": lambda c: c.list_resource_templates(),
    "resources/read": lambda c: c.read_resource("data://a"),
    "prompts/list": lambda c: c.list_prompts(),
    "prompts/get": lambda c: c.get_prompt("ask"),
    "completion/complete": lambda c: c.complete(
        PromptReference(type="ref/prompt", name="ask"), {"name": "topic", "value": ""}
    ),
}


@pytest.fixture(params=["auto", "legacy"])
def mode(request):
    """The current MCP protocol, and the one with an initialize handshake."""
    return request.param


@pytest.mark.parametrize("request_name", REQUESTS)
async def test_a_denied_request_is_unauthorized(request_name, mode):
    async with Client(server(FakePermit(lambda *_: False)), mode=mode) as client:
        with pytest.raises(McpError) as refusal:
            await REQUESTS[request_name](client)
    error = refusal.value.error
    assert (error.code, error.message, error.data) == (-32010, "Unauthorized", "denied by policy")


@pytest.mark.parametrize("request_name", REQUESTS)
async def test_a_pdp_failure_refuses_without_leaking_its_cause(request_name, mode):
    async with Client(server(BrokenPermit()), mode=mode) as client:
        with pytest.raises(McpError) as refusal:
            await REQUESTS[request_name](client)
    assert refusal.value.error.data == "authorization service unavailable"


@pytest.mark.parametrize(
    ("request_name", "action", "resource", "attributes"),
    [
        ("tools/list", "list", "mcp_server_tools", {"resource_type": "tools"}),
        ("tools/call", "my_tool", "mcp_server", {"tool_name": "my_tool"}),
        ("resources/list", "list", "mcp_server_resources", {}),
        ("resources/templates/list", "list", "mcp_server_resources", {}),
        ("resources/read", "read", "mcp_server_resources", {"resource_uri": "data://a"}),
        ("prompts/list", "list", "mcp_server_prompts", {}),
        ("prompts/get", "read", "mcp_server_prompts", {"prompt_name": "ask"}),
        ("completion/complete", "complete", "mcp_server_completion", {}),
    ],
)
async def test_how_a_request_maps_to_permit(request_name, action, resource, attributes, mode):
    permit = FakePermit()
    async with Client(server(permit), mode=mode) as client:
        if request_name != "completion/complete":
            await REQUESTS[request_name](client)
        else:
            permit.allow = lambda *_: False
            with pytest.raises(McpError):
                await REQUESTS[request_name](client)
    user, checked_action, checked = permit.checks[0]
    assert (user, checked_action, checked["type"]) == ({"key": "client"}, action, resource)
    assert checked["attributes"].items() >= {"mcp_method": request_name, **attributes}.items()
    assert "tenant" not in checked


async def test_lists_show_only_what_the_user_may_use(mode):
    permit = FakePermit(lambda action, _: action in {"list", "my_tool"})
    async with Client(server(permit), mode=mode) as client:
        assert [tool.name for tool in await client.list_tools()] == ["my_tool"]
        assert await client.list_resources() == []
        assert await client.list_resource_templates() == []
        assert await client.list_prompts() == []


async def test_list_filtering_can_be_turned_off():
    settings = Settings(identity_mode="fixed", filter_lists=False)
    permit = FakePermit(lambda action, _: action == "list")
    async with Client(server(permit, settings)) as client:
        assert len(await client.list_tools()) == 2


async def test_a_rule_can_use_a_tool_argument():
    def allow(action, resource):
        return action == "list" or resource["attributes"].get("arg_number", 0) > 10

    async with Client(server(FakePermit(allow))) as client:
        await client.call_tool("my_tool", {"number": 11})
        with pytest.raises(McpError, match="Unauthorized"):
            await client.call_tool("my_tool", {"number": 10})


def test_arguments_can_replace_neither_the_tool_name_nor_the_tenant():
    settings = Settings(identity_mode="fixed", tool_argument_prefix="")
    middleware = PermitMcpMiddleware(cast(Permit, FakePermit()), settings=settings)
    query = middleware._tool_query("delete", {"tool_name": "read", "tenant": "other"})
    assert query.attributes["tool_name"] == "delete"
    assert query._fields == ("action", "resource", "attributes")


async def test_skill_discovery_uses_the_same_check():
    mcp = server(FakePermit(lambda *_: False))
    with pytest.raises(AuthorizationError):
        await mcp._check_resource_access("data://a")


async def test_bypassed_methods_are_not_checked():
    permit = FakePermit(lambda *_: False)
    mcp = server(permit, bypass_methods=["server/discover", "tools/*"])
    async with Client(mcp) as client:
        assert len(await client.list_tools()) == 2
        await client.call_tool("my_tool")
        with pytest.raises(McpError, match="Unauthorized"):
            await client.list_prompts()
    assert [action for _, action, _ in permit.checks] == ["list"]


async def test_an_empty_bypass_list_checks_every_method():
    permit = FakePermit()
    async with Client(server(permit, bypass_methods=[])) as client:
        await client.list_tools()
    assert permit.checks[0][2]["type"] == "mcp_server_server"


async def call_over_http(mcp, token=None, headers=None):
    async with asgi_client(mcp, auth=token, headers=headers) as client:
        await client.call_tool("my_tool")


VERIFIER = StaticTokenVerifier(
    {
        "alice-token": {"client_id": "app", "scopes": [], "sub": "alice"},
        "app-token": {"client_id": "app", "scopes": []},
    }
)


async def test_token_mode_uses_the_token_fastmcp_verified():
    permit = FakePermit()
    await call_over_http(server(permit, Settings(), VERIFIER), "alice-token")
    user = permit.checks[0][0]
    assert user["key"] == "alice"
    assert user["attributes"]["jwt"]["sub"] == "alice"


@pytest.mark.parametrize(
    ("auth", "token", "reason"),
    [(None, None, "no verified access token"), (VERIFIER, "app-token", "the token names no user")],
)
async def test_token_mode_refuses_a_request_without_a_user(auth, token, reason):
    permit = FakePermit()
    with pytest.raises(McpError) as refusal:
        await call_over_http(server(permit, Settings(), auth), token)
    assert refusal.value.error.data == reason
    assert permit.checks == []


JWT_MODE = Settings(identity_mode="jwt", identity_jwt_secret=SECRET)


async def test_jwt_mode_uses_the_claims_of_a_valid_token():
    permit = FakePermit()
    await call_over_http(server(permit, JWT_MODE), jwt.encode({"sub": "bob"}, SECRET))
    assert permit.checks[0][0] == {"key": "bob", "attributes": {"jwt": {"sub": "bob"}}}


@pytest.mark.parametrize(
    ("headers", "reason"),
    [
        ({}, "no identity header"),
        ({"Authorization": "Basic x"}, "malformed identity header"),
        ({"Authorization": "Bearer x"}, "invalid token"),
        (
            {"Authorization": "Bearer " + jwt.encode({"sub": "bob"}, secrets.token_hex(32))},
            "invalid token",
        ),
        (
            {"Authorization": "Bearer " + jwt.encode({"sub": "bob", "exp": 1}, SECRET)},
            "invalid token",
        ),
        (
            {"Authorization": "Bearer " + jwt.encode({"sub": "bob", "aud": "other"}, SECRET)},
            "invalid token",
        ),
        ({"Authorization": "Bearer " + jwt.encode({"a": 1}, SECRET)}, "the token names no user"),
    ],
)
async def test_jwt_mode_refuses_what_it_can_not_verify(headers, reason):
    permit = FakePermit()
    with pytest.raises(McpError) as refusal:
        await call_over_http(server(permit, JWT_MODE), headers=headers)
    assert refusal.value.error.data == reason
    assert permit.checks == []


async def test_header_mode_uses_the_proxies_header():
    permit = FakePermit()
    settings = Settings(identity_mode="header", identity_header="X-User")
    await call_over_http(server(permit, settings), headers={"X-User": "carol"})
    assert permit.checks[0][0] == {"key": "carol"}
    with pytest.raises(McpError, match="Unauthorized"):
        await call_over_http(server(permit, settings))


async def test_audit_log(caplog):
    caplog.set_level(logging.INFO, "permit_fastmcp.middleware")
    permit = FakePermit(lambda action, _: action == "list")
    for enabled in (False, True):
        async with Client(server(permit, enable_audit_logging=enabled)) as client:
            await client.list_tools()
            with pytest.raises(McpError):
                await client.call_tool("my_tool")
        records = [r.message for r in caplog.records if r.name == "permit_fastmcp.middleware"]
        assert len(records) == (2 if enabled else 0)
    assert "Method: tools/call | Resource: mcp_server | Action: my_tool" in records[1]
    assert records[1].endswith("Reason: denied by policy")
