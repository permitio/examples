import logging
import secrets
from collections.abc import Callable
from typing import Any, cast

import jwt
import pytest
from fastmcp import Client, FastMCP
from fastmcp.apps.app import FastMCPApp
from fastmcp.exceptions import AuthorizationError, McpError
from fastmcp.server.auth.providers.jwt import StaticTokenVerifier
from fastmcp.server.middleware import MiddlewareContext
from fastmcp.server.providers.addressing import hashed_backend_name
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


async def test_arguments_can_replace_neither_the_tool_name_nor_the_tenant():
    permit = FakePermit()
    mcp = server(permit, Settings(identity_mode="fixed", tool_argument_prefix=""))

    @mcp.tool
    def delete(tool_name: str, mcp_method: str, tenant: str) -> str:
        return "ok"

    arguments = {"tool_name": "read", "mcp_method": "ping", "tenant": "other"}
    async with Client(mcp) as client:
        await client.call_tool("delete", arguments)
    resource = next(resource for _, action, resource in permit.checks if action == "delete")
    assert resource == {
        "type": "mcp_server",
        "attributes": {"tool_name": "delete", "mcp_method": "tools/call", "tenant": "other"},
    }


async def test_tools_with_similar_names_need_their_own_grants():
    permit = FakePermit(lambda action, _: action in {"list", "my_tool"})
    async with Client(server(permit)) as client:
        await client.call_tool("my_tool")
        with pytest.raises(McpError, match="Unauthorized"):
            await client.call_tool("my.tool")


def app(name):
    fastmcp_app = FastMCPApp(name)

    @fastmcp_app.tool
    def save(number: int = 0) -> str:
        return name

    return fastmcp_app


@pytest.mark.parametrize(("namespace", "listed_name"), [("", "save"), ("crm", "crm_save")])
async def test_an_app_ui_call_is_checked_as_the_listed_tool(namespace, listed_name, mode):
    permit = FakePermit(lambda action, _: action in {"list", listed_name})
    mcp = server(permit)
    mcp.add_provider(app("Contacts"), namespace=namespace)
    async with Client(mcp, mode=mode) as client:
        assert [tool.name for tool in await client.list_tools()] == [listed_name]
        permit.checks.clear()
        result = await client.call_tool(hashed_backend_name("Contacts", "save"), {"number": 3})
        assert result.data == "Contacts"
        attributes = permit.checks[0][2]["attributes"]
        assert (attributes["tool_name"], attributes["arg_number"]) == (listed_name, 3)
        permit.allow = lambda action, _: action != listed_name
        with pytest.raises(McpError, match="Unauthorized"):
            await client.call_tool(hashed_backend_name("Contacts", "save"))


async def test_a_grant_does_not_cover_another_apps_tool_of_the_same_name():
    permit = FakePermit(lambda action, _: action in {"list", "save"})
    mcp = server(permit)
    mcp.add_provider(app("Contacts"))
    mcp.add_provider(app("Orders"))
    orders_save = hashed_backend_name("Orders", "save")
    async with Client(mcp) as client:
        assert (await client.call_tool("save")).data == "Contacts"
        with pytest.raises(McpError, match="Unauthorized"):
            await client.call_tool(orders_save)
        permit.allow = lambda action, _: action in {"list", orders_save}
        assert (await client.call_tool(orders_save)).data == "Orders"


async def test_an_unknown_app_tool_is_checked_under_the_name_it_was_called_with():
    permit = FakePermit(lambda *_: False)
    name = hashed_backend_name("Missing", "save")
    async with Client(server(permit)) as client:
        with pytest.raises(McpError, match="Unauthorized"):
            await client.call_tool(name)
    assert permit.checks[0][1] == name


async def test_the_outermost_server_checks_mounted_tools_under_their_namespaced_names(mode):
    permit = FakePermit(lambda action, _: action == "list")
    child = FastMCP("child")
    child.tool(lambda: "ok", name="boom")
    mcp = server(permit)
    mcp.mount(child, namespace="c")
    async with Client(mcp, mode=mode) as client:
        with pytest.raises(McpError) as refusal:
            await client.call_tool("c_boom")
    assert refusal.value.error.code == -32010
    assert permit.checks[0][1] == "c_boom"


async def test_tool_arguments_can_stay_in_one_attribute():
    permit = FakePermit()
    settings = Settings(identity_mode="fixed", flatten_tool_arguments=False)
    async with Client(server(permit, settings)) as client:
        await client.call_tool("my_tool", {"number": 3})
    assert permit.checks[0][2]["attributes"] == {
        "arguments": {"number": 3},
        "tool_name": "my_tool",
        "mcp_method": "tools/call",
    }


async def test_resource_and_action_prefixes():
    permit = FakePermit()
    settings = Settings(
        identity_mode="fixed",
        prefix_resource_with_server_name=False,
        resource_prefix="shop_",
        action_prefix="can-",
    )
    async with Client(server(permit, settings)) as client:
        await client.get_prompt("ask", {"topic": "y"})
    _, action, resource = permit.checks[0]
    assert (action, resource["type"]) == ("can-read", "shop_prompts")
    assert resource["attributes"]["arguments"] == {"topic": "y"}


async def test_a_message_without_a_method_is_checked():
    async def handler(context):
        pytest.fail("the request was handled")

    permit = FakePermit(lambda *_: False)
    middleware = PermitMcpMiddleware(cast(Permit, permit), settings=FIXED)
    with pytest.raises(McpError, match="Unauthorized"):
        await middleware(MiddlewareContext(message=None), handler)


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


async def test_lists_show_entries_whose_use_is_bypassed():
    permit = FakePermit(lambda action, _: action == "list")
    async with Client(server(permit, bypass_methods=["server/discover", "tools/call"])) as client:
        assert len(await client.list_tools()) == 2
        assert await client.list_prompts() == []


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
        ({"Authorization": "Basic Bearer x"}, "malformed identity header"),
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


async def test_jwt_mode_accepts_only_its_audience():
    settings = Settings(
        identity_mode="jwt", identity_jwt_secret=SECRET, identity_jwt_audience="this-server"
    )
    permit = FakePermit()
    await call_over_http(
        server(permit, settings), jwt.encode({"sub": "bob", "aud": "this-server"}, SECRET)
    )
    assert permit.checks[0][0]["key"] == "bob"
    for claims in ({"sub": "bob"}, {"sub": "bob", "aud": "other"}):
        with pytest.raises(McpError) as refusal:
            await call_over_http(server(permit, settings), jwt.encode(claims, SECRET))
        assert refusal.value.error.data == "invalid token"


async def test_another_claim_can_name_the_user():
    settings = Settings(identity_mode="jwt", identity_jwt_secret=SECRET, identity_jwt_field="email")
    permit = FakePermit()
    claims = {"sub": "1", "email": "bob@example.com"}
    await call_over_http(server(permit, settings), jwt.encode(claims, SECRET))
    assert permit.checks[0][0]["key"] == "bob@example.com"


async def test_header_mode_uses_the_proxies_header():
    permit = FakePermit()
    settings = Settings(identity_mode="header", identity_header="X-User")
    await call_over_http(server(permit, settings), headers={"X-User": "carol"})
    assert permit.checks[0][0] == {"key": "carol"}
    with pytest.raises(McpError, match="Unauthorized"):
        await call_over_http(server(permit, settings))


async def test_the_environment_turns_the_audit_log_off(caplog, monkeypatch):
    monkeypatch.setenv("PERMIT_MCP_IDENTITY_MODE", "fixed")
    monkeypatch.setenv("PERMIT_MCP_ENABLE_AUDIT_LOGGING", "false")
    caplog.set_level(logging.INFO, "permit_fastmcp.middleware")
    async with Client(server(FakePermit(), settings=None)) as client:
        await client.list_tools()
    assert not [r for r in caplog.records if r.name == "permit_fastmcp.middleware"]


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
