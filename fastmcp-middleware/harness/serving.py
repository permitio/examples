"""Runs a FastMCP server over HTTP inside the test, for the policy and identity parts."""

import asyncio
import socket
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

import uvicorn
from fastmcp import FastMCP


@asynccontextmanager
async def http_url(mcp: FastMCP) -> AsyncGenerator[str]:
    """Serve on a free local port, and stop the server cleanly at the end.

    FastMCP's `run_server_async` cancels its server and leaves the listening socket open, which
    fails the test that happens to run when Python collects it.
    """
    listener = socket.create_server(("127.0.0.1", 0))
    port = listener.getsockname()[1]
    config = uvicorn.Config(mcp.http_app(), log_level="warning", timeout_graceful_shutdown=5)
    server = uvicorn.Server(config)
    # The socket already listens, so a client that connects early waits instead of failing.
    async with asyncio.TaskGroup() as group:
        group.create_task(server.serve(sockets=[listener]))
        try:
            yield f"http://127.0.0.1:{port}/mcp"
        finally:
            server.should_exit = True
