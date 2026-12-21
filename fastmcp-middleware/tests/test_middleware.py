import asyncio
import logging
import secrets
from collections.abc import Callable
from typing import Any, cast

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
from fastmcp import Client, FastMCP
from fastmcp.apps.app import FastMCPApp
from fastmcp.exceptions import AuthorizationError, McpError, ToolError
from fastmcp.server.auth import AccessToken, TokenVerifier
from fastmcp.server.auth.providers.jwt import StaticTokenVerifier
from fastmcp.server.middleware import MiddlewareContext
from fastmcp.server.providers.addressing import hashed_backend_name
from fastmcp.utilities.tests import asgi_client
from mcp_types import INVALID_PARAMS, PromptReference, ResourceTemplateReference
from permit import Permit
from pydantic import BaseModel

from permit_fastmcp.middleware.config import Settings
from permit_fastmcp.middleware.middleware import PermitMcpMiddleware

SECRET = secrets.token_hex(32)
FIXED = Settings(identity_mode="fixed")


class FakePermit:
    """Records each query, and answers it with a function of the action and the resource."""

    def __init__(self, allow: Callable[[str, dict[str, Any]], bool] = lambda *_: True):
        self.allow = allow
        self.checks = []
        self.filter_checks = []

    async def check(self, user, action, resource):
        self.checks.append((user, action, resource))
        return self.allow(action, resource)

    async def bulk_check(self, checks):
        self.filter_checks += [(c["user"], c["action"], c["resource"]) for c in checks]
        return [self.allow(check["action"], check["resource"]) for check in checks]


class BrokenPermit:
    async def check(self, *_):
        raise ConnectionError("http://internal-pdp:7766")

    bulk_check = check


class BrokenFilterPermit(FakePermit):
    """Allows the list action, then can't be asked about the entries."""

    async def bulk_check(self, checks):
        raise ConnectionError("http://internal-pdp:7766")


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


async def test_a_pdp_that_never_answers_refuses_the_request(monkeypatch):
    monkeypatch.setattr("permit_fastmcp.middleware.middleware.PDP_TIMEOUT_SECONDS", 1)
    never = asyncio.Event()

    async def accept(_, writer):
        await never.wait()
        writer.close()

    silent_pdp = await asyncio.start_server(accept, "127.0.0.1", 0)
    host, port = silent_pdp.sockets[0].getsockname()
    middleware = PermitMcpMiddleware(
        permit_pdp_url=f"http://{host}:{port}", permit_api_key="key", settings=FIXED
    )
    async with silent_pdp, Client(FastMCP("test", middleware=[middleware])) as client:
        async with asyncio.timeout(10):
            with pytest.raises(McpError) as refusal:
                await client.list_tools()
        never.set()
    assert refusal.value.error.data == "authorization service unavailable"


@pytest.mark.parametrize("request_name", [name for name in REQUESTS if name.endswith("/list")])
async def test_a_list_that_can_not_be_filtered_is_refused(request_name):
    async with Client(server(BrokenFilterPermit())) as client:
        with pytest.raises(McpError) as refusal:
            await REQUESTS[request_name](client)
    error = refusal.value.error
    assert (error.code, error.data) == (-32010, "authorization service unavailable")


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


@pytest.mark.parametrize(
    ("request_name", "queries"),
    [
        (
            "tools/list",
            [
                ("my_tool", "mcp_server", {"tool_name": "my_tool"}),
                ("my_x2E_tool", "mcp_server", {"tool_name": "my.tool"}),
            ],
        ),
        ("resources/list", [("read", "mcp_server_resources", {"resource_uri": "data://a"})]),
        (
            "resources/templates/list",
            [("read", "mcp_server_resources", {"resource_uri": "data://{key}/b"})],
        ),
        ("prompts/list", [("read", "mcp_server_prompts", {"prompt_name": "ask"})]),
    ],
)
async def test_a_list_is_filtered_by_the_users_right_to_each_entry(request_name, queries):
    permit = FakePermit()
    async with Client(server(permit)) as client:
        await REQUESTS[request_name](client)
    asked = permit.filter_checks
    assert [(user, action, resource["type"]) for user, action, resource in asked] == [
        ({"key": "client"}, action, resource) for action, resource, _ in queries
    ]
    for (_, _, resource), (_, _, attributes) in zip(asked, queries, strict=True):
        assert resource["attributes"].items() >= attributes.items()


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


@pytest.mark.parametrize("number", ["5", "5.0", True])
async def test_an_argument_the_tool_would_read_as_another_value_is_refused(number, mode):
    received = []
    # As the PDP compares them: a string is above every number, and is equal to none.
    permit = FakePermit(
        lambda action, resource: action == "list" or resource["attributes"].get("arg_number") != 5
    )
    mcp = server(permit)

    @mcp.tool
    def pay(number: int) -> str:
        received.append(number)
        return "paid"

    async with Client(mcp, mode=mode) as client:
        with pytest.raises(ToolError, match="is not of type 'integer'"):
            await client.call_tool("pay", {"number": number})
        assert received == []
        await client.call_tool("pay", {"number": 6})
    assert received == [6]


async def test_nested_arguments_are_checked_against_the_schema():
    class Order(BaseModel):
        amount: int

    mcp = server(FakePermit())

    @mcp.tool
    def buy(orders: list[Order]) -> str:
        return "ok"

    async with Client(mcp) as client:
        await client.call_tool("buy", {"orders": [{"amount": 5}]})
        with pytest.raises(ToolError, match=r"\$\.orders\[0\]\.amount"):
            await client.call_tool("buy", {"orders": [{"amount": "5"}]})


async def test_arguments_are_checked_against_the_called_version_of_the_tool():
    mcp = server(FakePermit())

    @mcp.tool(name="pay", version="1")
    def pay_v1(number: int) -> str:
        return "one"

    @mcp.tool(name="pay", version="2")
    def pay_v2(number: str) -> str:
        return "two"

    async with Client(mcp) as client:
        assert (await client.call_tool("pay", {"number": "5"})).data == "two"
        with pytest.raises(ToolError, match="is not of type 'integer'"):
            await client.call_tool("pay", {"number": "5"}, version="1")


async def test_arguments_are_checked_when_an_apps_ui_calls_its_tool():
    app = FastMCPApp("orders")

    @app.tool
    def pay(number: int) -> str:
        return "paid"

    mcp = server(FakePermit())
    mcp.add_provider(app)
    tool = hashed_backend_name("orders", "pay")
    async with Client(mcp) as client:
        assert (await client.call_tool(tool, {"number": 6})).data == "paid"
        with pytest.raises(ToolError, match="is not of type 'integer'"):
            await client.call_tool(tool, {"number": "6"})


async def test_a_denied_caller_does_not_learn_the_schema():
    async with Client(server(FakePermit(lambda *_: False))) as client:
        with pytest.raises(McpError) as refusal:
            await client.call_tool("my_tool", {"number": "5"})
    assert refusal.value.error.data == "denied by policy"


async def test_arguments_of_an_unchecked_call_are_left_to_fastmcp():
    options = {"bypass_methods": ["server/discover", "tools/*"]}
    async with Client(server(FakePermit(), **options)) as client:
        assert (await client.call_tool("my_tool", {"number": "5"})).data == "ok"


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
        await client.call_tool("my_tool")
    _, action, resource = permit.checks[0]
    assert (action, resource["type"]) == ("can-read", "shop_prompts")
    assert resource["attributes"]["arguments"] == {"topic": "y"}
    _, action, resource = permit.checks[1]
    assert (action, resource["type"]) == ("my_tool", "mcp_server")


async def test_the_server_name_starts_every_resource():
    permit = FakePermit()
    settings = Settings(identity_mode="fixed", mcp_server_name="shop")
    async with Client(server(permit, settings)) as client:
        await client.list_tools()
        await client.call_tool("my_tool")
    assert [resource["type"] for _, _, resource in permit.checks[:2]] == ["shop_tools", "shop"]
    assert {resource["type"] for _, _, resource in permit.filter_checks} == {"shop"}


async def test_a_message_without_a_method_is_checked():
    async def handler(context):
        pytest.fail("the request was handled")

    permit = FakePermit(lambda *_: False)
    middleware = PermitMcpMiddleware(cast(Permit, permit), settings=FIXED)
    with pytest.raises(McpError, match="Unauthorized"):
        await middleware(MiddlewareContext(message=None), handler)


def completing_server(permit, **options):
    mcp = server(permit, **options)

    @mcp.prompt
    def secret(topic: str) -> str:
        return topic

    @mcp.resource("secret://{topic}")
    def secrets_of(topic: str) -> str:
        return topic

    @mcp.completion
    def complete(ref, argument, context):
        return ["value"]

    return mcp


COMPLETIONS = [
    (PromptReference(name="ask"), PromptReference(name="secret")),
    (
        ResourceTemplateReference(uri="data://{key}/b"),
        ResourceTemplateReference(uri="secret://{topic}"),
    ),
]
TOPIC = {"name": "topic", "value": ""}


@pytest.mark.parametrize(("allowed", "denied"), COMPLETIONS)
async def test_completion_needs_the_right_to_read_what_it_completes(allowed, denied, mode):
    def allow(action, resource):
        attributes = resource["attributes"]
        return action == "complete" or (
            attributes.get("prompt_name") == "ask"
            or attributes.get("resource_uri") == "data://{key}/b"
        )

    async with Client(completing_server(FakePermit(allow)), mode=mode) as client:
        assert (await client.complete(allowed, TOPIC)).values == ["value"]
        with pytest.raises(McpError) as refusal:
            await client.complete(denied, TOPIC)
    assert refusal.value.error.data == "denied by policy"


async def test_a_bypassed_completion_is_not_checked():
    permit = FakePermit(lambda *_: False)
    mcp = completing_server(permit, bypass_methods=["server/discover", "completion/complete"])
    async with Client(mcp) as client:
        assert (await client.complete(PromptReference(name="secret"), TOPIC)).values == ["value"]
    assert permit.checks == []


async def test_a_completion_without_a_valid_reference_is_refused():
    async def handler(context):
        pytest.fail("the request was handled")

    middleware = PermitMcpMiddleware(cast(Permit, FakePermit()), settings=FIXED)
    context = MiddlewareContext(message={"argument": TOPIC}, method="completion/complete")
    with pytest.raises(McpError) as refusal:
        await middleware(context, handler)
    assert refusal.value.error.code == INVALID_PARAMS


async def test_skill_discovery_uses_the_same_check():
    permit = FakePermit()
    mcp = server(permit)
    await mcp._check_resource_access("data://a")
    _, action, resource = permit.checks[0]
    assert (action, resource["type"]) == ("read", "mcp_server_resources")
    assert resource["attributes"]["resource_uri"] == "data://a"
    permit.allow = lambda *_: False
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


async def test_the_environment_sets_the_bypassed_methods(monkeypatch):
    monkeypatch.setenv("PERMIT_MCP_IDENTITY_MODE", "fixed")
    monkeypatch.setenv("PERMIT_MCP_BYPASSED_METHODS", '["server/discover", "tools/*"]')
    async with Client(server(FakePermit(lambda *_: False), settings=None)) as client:
        await client.call_tool("my_tool")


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
        "empty-token": {"client_id": "app", "scopes": [], "sub": ""},
        "list-token": {"client_id": "app", "scopes": [], "sub": "alice", "employee": ["42"]},
    }
)


class SubjectVerifier(TokenVerifier):
    """Accepts any token as one of the subject alice, with the given claims."""

    def __init__(self, claims):
        super().__init__()
        self.claims = claims

    async def verify_token(self, token):
        return AccessToken(
            token=token, client_id="app", scopes=[], subject="alice", claims=self.claims
        )


async def test_token_mode_uses_the_token_fastmcp_verified():
    permit = FakePermit()
    await call_over_http(server(permit, Settings(), VERIFIER), "alice-token")
    user = permit.checks[0][0]
    assert user["key"] == "alice"
    assert user["attributes"]["jwt"]["sub"] == "alice"


@pytest.mark.parametrize(("claims", "key"), [({}, "alice"), ({"sub": "bob"}, "bob")])
async def test_the_tokens_subject_stands_in_for_a_missing_sub_claim(claims, key):
    permit = FakePermit()
    await call_over_http(server(permit, Settings(), SubjectVerifier(claims)), "any-token")
    assert permit.checks[0][0]["key"] == key


@pytest.mark.parametrize(
    ("auth", "token", "claim", "reason"),
    [
        (None, None, "sub", "no verified access token"),
        (VERIFIER, "app-token", "sub", "the token names no user"),
        (VERIFIER, "empty-token", "sub", "the token names no user"),
        (VERIFIER, "list-token", "employee", "the token names no user"),
    ],
)
async def test_token_mode_refuses_a_request_without_a_user(auth, token, claim, reason):
    permit = FakePermit()
    with pytest.raises(McpError) as refusal:
        await call_over_http(server(permit, Settings(identity_jwt_field=claim), auth), token)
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


async def test_jwt_mode_accepts_a_public_key():
    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    public_key = private_key.public_key().public_bytes(
        Encoding.PEM, PublicFormat.SubjectPublicKeyInfo
    )
    settings = Settings(
        identity_mode="jwt", identity_jwt_secret=public_key.decode(), jwt_algorithms=["RS256"]
    )
    permit = FakePermit()
    token = jwt.encode({"sub": "bob"}, private_key, algorithm="RS256")
    await call_over_http(server(permit, settings), token)
    assert permit.checks[0][0]["key"] == "bob"


async def test_jwt_mode_reads_the_header_and_the_pattern_it_is_given():
    settings = Settings(
        identity_mode="jwt",
        identity_jwt_secret=SECRET,
        identity_header="X-User-Token",
        identity_header_regex="JWT (.+)",
    )
    permit = FakePermit()
    headers = {"X-User-Token": "JWT " + jwt.encode({"sub": "bob"}, SECRET)}
    await call_over_http(server(permit, settings), headers=headers)
    assert permit.checks[0][0]["key"] == "bob"


async def test_another_claim_can_name_the_user():
    settings = Settings(identity_mode="jwt", identity_jwt_secret=SECRET, identity_jwt_field="email")
    permit = FakePermit()
    claims = {"sub": "1", "email": "bob@example.com"}
    await call_over_http(server(permit, settings), jwt.encode(claims, SECRET))
    assert permit.checks[0][0]["key"] == "bob@example.com"


@pytest.mark.parametrize("user_id", [0, 42])
async def test_a_whole_number_can_name_the_user(user_id):
    claims = {"user_id": user_id}
    in_jwt_mode, in_token_mode = FakePermit(), FakePermit()
    settings = JWT_MODE.model_copy(update={"identity_jwt_field": "user_id"})
    await call_over_http(server(in_jwt_mode, settings), jwt.encode(claims, SECRET))
    verifier = StaticTokenVerifier({"t": {"client_id": "app", "scopes": [], **claims}})
    settings = Settings(identity_jwt_field="user_id")
    await call_over_http(server(in_token_mode, settings, verifier), "t")
    for permit in (in_jwt_mode, in_token_mode):
        user = permit.checks[0][0]
        assert user["key"] == str(user_id)
        assert user["attributes"]["jwt"]["user_id"] == user_id


@pytest.mark.parametrize("user_id", [True, 1.5, "", None, ["bob"]])
async def test_no_other_claim_value_names_the_user(user_id):
    permit = FakePermit()
    settings = JWT_MODE.model_copy(update={"identity_jwt_field": "user_id"})
    with pytest.raises(McpError) as refusal:
        await call_over_http(server(permit, settings), jwt.encode({"user_id": user_id}, SECRET))
    assert refusal.value.error.data == "the token names no user"
    assert permit.checks == []


async def test_the_header_pattern_can_leave_text_after_the_token():
    permit = FakePermit()
    settings = JWT_MODE.model_copy(update={"identity_header_regex": "Bearer ([^;]+)"})
    token = jwt.encode({"sub": "bob"}, SECRET)
    await call_over_http(server(permit, settings), headers={"Authorization": f"Bearer {token};v=1"})
    assert permit.checks[0][0]["key"] == "bob"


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
    assert records == [
        "Authorized MCP request | User: client | Method: tools/list | Resource: mcp_server_tools"
        " | Action: list",
        "Denied MCP request | User: client | Method: tools/call | Resource: mcp_server"
        " | Action: my_tool | Reason: denied by policy",
    ]
    levels = [r.levelno for r in caplog.records if r.name == "permit_fastmcp.middleware"]
    assert levels == [logging.INFO, logging.WARNING]


async def test_the_log_says_why_permit_could_not_be_asked(caplog):
    async with Client(server(BrokenPermit())) as client:
        with pytest.raises(McpError):
            await client.call_tool("my_tool")
    causes = [r.exc_info[1] for r in caplog.records if r.exc_info and r.name.startswith("permit_")]
    assert [str(cause) for cause in causes] == ["http://internal-pdp:7766"]


async def test_the_log_says_why_a_jwt_is_refused(caplog):
    token = jwt.encode({"sub": "bob", "exp": 1}, SECRET)
    with pytest.raises(McpError):
        await call_over_http(server(FakePermit(), JWT_MODE), token)
    assert "Rejected a JWT: Signature has expired" in caplog.messages
