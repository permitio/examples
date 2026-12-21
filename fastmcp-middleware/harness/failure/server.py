"""The server the tests run: `python server.py` for stdio, `python server.py 8123` for HTTP."""

import logging
import os
import sys

from fastmcp import FastMCP
from fastmcp.server.auth.providers.jwt import JWTVerifier
from fastmcp.server.dependencies import get_access_token

from permit_fastmcp.middleware.middleware import PermitMcpMiddleware

logging.basicConfig(level=logging.INFO)
mcp = FastMCP(
    "Failure harness",
    auth=JWTVerifier(public_key=os.environ["DEMO_JWT_SECRET"], algorithm="HS256"),
    middleware=[PermitMcpMiddleware()],
)


def _caller() -> str:
    token = get_access_token()
    return str(token.claims["sub"]) if token else "no token"


@mcp.tool
def whoami() -> str:
    """The caller's user key."""
    return _caller()


@mcp.tool
def erase() -> str:
    """The caller's user key, from a second tool that is granted separately."""
    return _caller()


if __name__ == "__main__":
    if len(sys.argv) > 1:
        mcp.run(transport="http", port=int(sys.argv[1]), show_banner=False)
    else:
        mcp.run(show_banner=False)
