"""Starting the demo's MCP server as a subprocess and connecting to it."""

import os
import sys
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

from app.catalog import ACCESS_ELEMENT, APPROVAL_MANAGEMENT_ELEMENT, RESOURCE
from app.config import Settings

# Passed on when set: they choose the CA certificates the server's HTTPS calls trust.
PASSED_ON = ("SSL_CERT_FILE", "SSL_CERT_DIR")


def server_env(settings: Settings, username: str) -> dict[str, str]:
    """The MCP server's environment: its own settings and the ones permit-mcp reads.

    The model's API key and the token secret stay out of it.

    Args:
        settings: The app's settings.
        username: The signed-in user, from the verified token. Every tool acts as this user.
    """
    env = {
        "PERMIT_API_KEY": settings.permit_api_key.get_secret_value(),
        "PERMIT_API_URL": settings.permit_api_url,
        "PERMIT_PDP_URL": settings.permit_pdp_url,
        "PERMIT_TENANT": settings.tenant,
        "PERMIT_RESOURCE": RESOURCE,
        "PERMIT_ACCESS_REQUEST_ELEMENT": ACCESS_ELEMENT,
        "PERMIT_OPERATION_APPROVAL_ELEMENT": APPROVAL_MANAGEMENT_ELEMENT,
        "PERMIT_MCP_USER": username,
        "DB_PATH": str(settings.db_path.resolve()),
    }
    env.update({name: os.environ[name] for name in PASSED_ON if name in os.environ})
    return env


def server_parameters(settings: Settings, username: str) -> StdioServerParameters:
    """How to start a user's MCP server: this Python, `-m app.food_ordering_mcp`."""
    return StdioServerParameters(
        command=sys.executable,
        args=["-m", "app.food_ordering_mcp"],
        env=server_env(settings, username),
    )


@asynccontextmanager
async def open_session(parameters: StdioServerParameters) -> AsyncGenerator[ClientSession]:
    """Starts the MCP server and yields an initialized session; stops the server on exit."""
    async with (
        stdio_client(parameters) as (read, write),
        ClientSession(read, write) as session,
    ):
        await session.initialize()
        yield session
