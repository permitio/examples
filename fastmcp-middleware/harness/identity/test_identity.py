"""Who the caller is, in every identity mode, against a real PDP and Permit backend."""

import secrets
import time
from typing import Literal

import httpx2
import jwt
import pytest
from fastmcp.exceptions import ToolError
from fastmcp.server.auth.providers.jwt import JWTVerifier, RSAKeyPair

from harness.identity.support import Caller, Policy, serve
from permit_fastmcp.middleware.config import IdentityMode, Settings

ISSUER = "https://issuer.example.com"
AUDIENCE = "mcp-harness"
DENIED = "denied by policy"


def verifier(keys: RSAKeyPair) -> JWTVerifier:
    """FastMCP's own check of the bearer token."""
    return JWTVerifier(public_key=keys.public_key, issuer=ISSUER, audience=AUDIENCE)


@pytest.mark.parametrize("mode", ["auto", "legacy"])
async def test_token_mode_applies_the_policy_of_the_verified_user(
    policy: Policy, mode: Literal["auto", "legacy"]
) -> None:
    """The same call runs for the user with the role and is refused for the one without."""
    alice = await policy.add_user(policy.key("alice"), "teller")
    keys = RSAKeyPair.generate()

    def caller(user: str) -> Caller:
        return Caller(keys.create_token(user, ISSUER, AUDIENCE), mode=mode)

    async with serve(Settings(mcp_server_name=policy.name), verifier(keys)) as server:
        await server.call(caller(alice))
        assert await server.refusal(caller(policy.key("bob"))) == DENIED


async def test_token_mode_never_runs_a_tool_for_an_unverified_token(policy: Policy) -> None:
    """FastMCP answers 401 to each bad token, although its user may call the tool."""
    alice = await policy.add_user(policy.key("alice"), "teller")
    keys = RSAKeyPair.generate()
    tokens = {
        "missing": None,
        "forged": RSAKeyPair.generate().create_token(alice, ISSUER, AUDIENCE),
        "expired": keys.create_token(alice, ISSUER, AUDIENCE, expires_in_seconds=-60),
        "other audience": keys.create_token(alice, ISSUER, "another-service"),
        "other issuer": keys.create_token(alice, "https://other.example.com", AUDIENCE),
    }
    request = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": {"name": "refund", "arguments": {}},
    }
    async with (
        serve(Settings(mcp_server_name=policy.name), verifier(keys)) as server,
        httpx2.AsyncClient(headers={"Accept": "application/json, text/event-stream"}) as http,
    ):
        await server.call(Caller(keys.create_token(alice, ISSUER, AUDIENCE)))
        server.ran.clear()
        statuses = {}
        for case, token in tokens.items():
            headers = {"Authorization": f"Bearer {token}"} if token else {}
            response = await http.post(server.url, json=request, headers=headers)
            statuses[case] = response.status_code
    assert statuses == dict.fromkeys(tokens, 401)
    assert server.ran == []


async def test_token_mode_takes_the_user_from_the_configured_claim(policy: Policy) -> None:
    """The email claim is the user's key. Without it, or without a token, nobody is asked for."""
    email = f"{policy.name}@example.com"
    await policy.add_user(email, "teller")
    keys = RSAKeyPair.generate()
    with_email = keys.create_token(
        "subject-1", ISSUER, AUDIENCE, additional_claims={"email": email}
    )
    settings = Settings(mcp_server_name=policy.name, identity_jwt_field="email")
    async with serve(settings, verifier(keys)) as server:
        await server.call(Caller(with_email))
        without_email = Caller(keys.create_token(email, ISSUER, AUDIENCE))
        assert await server.refusal(without_email) == "the token names no user"
    async with serve(settings) as open_server:
        assert await open_server.refusal(Caller(with_email)) == "no verified access token"


async def test_jwt_mode_accepts_only_a_token_it_can_verify(policy: Policy) -> None:
    """The middleware's own check: signature, algorithm, expiry, audience, then the policy."""
    alice = await policy.add_user(policy.key("alice"), "teller")
    secret = secrets.token_hex(32)
    claims = {"sub": alice, "aud": AUDIENCE, "exp": int(time.time()) + 3600}
    invalid = {
        "forged": jwt.encode(claims, secrets.token_hex(32), algorithm="HS256"),
        "unsigned": jwt.encode(claims, "", algorithm="none"),
        "other algorithm": jwt.encode(claims, secret, algorithm="HS384"),
        "expired": jwt.encode({**claims, "exp": int(time.time()) - 60}, secret, "HS256"),
        "other audience": jwt.encode({**claims, "aud": "another-service"}, secret, "HS256"),
        "no audience": jwt.encode({"sub": alice, "exp": claims["exp"]}, secret, "HS256"),
    }
    settings = Settings(
        mcp_server_name=policy.name,
        identity_mode=IdentityMode.jwt,
        identity_jwt_secret=secret,
        identity_jwt_audience=AUDIENCE,
    )
    async with serve(settings) as server:
        await server.call(Caller(jwt.encode(claims, secret, "HS256")))
        reasons = {case: await server.refusal(Caller(token)) for case, token in invalid.items()}
        assert reasons == dict.fromkeys(invalid, "invalid token")
        assert await server.refusal(Caller()) == "no identity header"
        basic = Caller(headers={"Authorization": "Basic YWxpY2U6eA=="})
        assert await server.refusal(basic) == "malformed identity header"
        bob = Caller(jwt.encode({**claims, "sub": policy.key("bob")}, secret, "HS256"))
        assert await server.refusal(bob) == DENIED


async def test_header_mode_uses_only_the_configured_header(policy: Policy) -> None:
    """The proxy's header names the user, and a bearer token doesn't stand in for it."""
    alice = await policy.add_user(policy.key("alice"), "teller")
    settings = Settings(
        mcp_server_name=policy.name, identity_mode=IdentityMode.header, identity_header="X-User"
    )
    async with serve(settings) as server:
        await server.call(Caller(headers={"X-User": alice}))
        assert await server.refusal(Caller(headers={"X-User": policy.key("bob")})) == DENIED
        assert await server.refusal(Caller(token=alice)) == "no identity header"


async def test_fixed_mode_ignores_what_the_caller_says(policy: Policy) -> None:
    """Every caller is the configured user, whichever user the request names."""
    alice = await policy.add_user(policy.key("alice"), "teller")

    def settings(user: str) -> Settings:
        return Settings(
            mcp_server_name=policy.name,
            identity_mode=IdentityMode.fixed,
            identity_fixed_value=user,
        )

    async with serve(settings(alice)) as server:
        await server.call(Caller())
    async with serve(settings(policy.key("service"))) as server:
        assert await server.refusal(Caller(alice, headers={"X-User": alice})) == DENIED


async def test_the_permit_client_decides_the_tenant(policy: Policy) -> None:
    """A role counts only in its tenant, and a tool argument can't choose another one."""
    acme = await policy.add_tenant("acme")
    alice = await policy.add_user(policy.key("alice"), "teller", tenant=acme)
    carol = await policy.add_user(policy.key("carol"), "teller")
    settings = Settings(
        mcp_server_name=policy.name,
        identity_mode=IdentityMode.header,
        identity_header="X-User",
        tool_argument_prefix="",
    )
    as_alice, as_carol = Caller(headers={"X-User": alice}), Caller(headers={"X-User": carol})
    async with serve(settings) as default_server:
        await default_server.call(as_carol)
        assert await default_server.refusal(as_alice) == DENIED
        assert await default_server.refusal(as_alice, arguments={"tenant": acme}) == DENIED
    async with serve(settings, tenant=acme) as acme_server:
        await acme_server.call(as_alice)
        assert await acme_server.refusal(as_carol) == DENIED


async def test_an_attribute_rule_decides_on_a_tool_argument(policy: Policy) -> None:
    """A clerk may refund up to 100. The tool is left out of the list, but still callable."""
    await policy.allow_clerks_to_refund("less-than-equals", 100)
    alice = await policy.add_user(policy.key("alice"), "clerk")
    small_refund = {"type": policy.name, "attributes": {"arg_amount": 1}}
    await policy.wait_until_allowed(alice, "refund", small_refund)
    settings = Settings(
        mcp_server_name=policy.name, identity_mode=IdentityMode.header, identity_header="X-User"
    )
    caller = Caller(headers={"X-User": alice})
    async with serve(settings) as server:
        await server.call(caller, arguments={"amount": 100})
        assert await server.refusal(caller, arguments={"amount": 101}) == DENIED
        assert await server.refusal(caller) == DENIED
        async with server.client(caller) as client:
            assert [tool.name for tool in await client.list_tools()] == ["balance"]


async def test_a_number_sent_as_text_does_not_pass_an_attribute_rule(policy: Policy) -> None:
    """The PDP finds the text "5" greater than 10, so the middleware refuses it after the PDP."""
    await policy.allow_clerks_to_refund("greater-than", 10)
    alice = await policy.add_user(policy.key("alice"), "clerk")
    as_text = {"type": policy.name, "attributes": {"arg_amount": "5"}}
    await policy.wait_until_allowed(alice, "refund", as_text)
    settings = Settings(
        mcp_server_name=policy.name, identity_mode=IdentityMode.header, identity_header="X-User"
    )
    caller = Caller(headers={"X-User": alice})
    async with serve(settings) as server:
        await server.call(caller, arguments={"amount": 11})
        assert await server.refusal(caller, arguments={"amount": 5}) == DENIED
        async with server.client(caller) as client:
            server.ran.clear()
            for amount in ("5", "5.0", "-1"):
                with pytest.raises(ToolError, match=r"\$\.amount: .* is not of type 'integer'"):
                    await client.call_tool("refund", {"amount": amount})
        assert server.ran == []
