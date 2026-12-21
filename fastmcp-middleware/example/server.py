"""A FastMCP server whose requests Permit authorizes, for the user in a verified JWT."""

import os

from fastmcp import FastMCP
from fastmcp.server.auth import AccessToken
from fastmcp.server.auth.providers.jwt import JWTVerifier
from fastmcp.server.dependencies import CurrentAccessToken

from permit_fastmcp.middleware.middleware import PermitMcpMiddleware

# A demo secret shared with mint_token.py. A real server gives JWTVerifier its provider's jwks_uri.
verifier = JWTVerifier(public_key=os.environ["DEMO_JWT_SECRET"], algorithm="HS256")
mcp = FastMCP("Permit demo", auth=verifier, middleware=[PermitMcpMiddleware()])


@mcp.tool
def greet(name: str) -> str:
    """Greet someone by name."""
    return f"Hello, {name}!"


@mcp.tool(name="greet-jwt")
def greet_jwt(token: AccessToken = CurrentAccessToken()) -> str:  # noqa: B008 - FastMCP injects it
    """Greet the signed-in user."""
    return f"Hello, {token.claims['sub']}! (secure)"


@mcp.tool(name="conditional-greet")
def conditional_greet(name: str, number: int) -> str:
    """Greet someone, when the policy accepts the number."""
    return f"Hello, {name}! Your number is {number}."


if __name__ == "__main__":
    mcp.run(transport="http", port=int(os.environ.get("PORT", "8000")))
