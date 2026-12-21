"""Show what one user may do on the example server: python -m example.client bob."""

import asyncio
import os
import sys

from fastmcp import Client
from fastmcp.exceptions import McpError

from example.mint_token import mint

CALLS = (
    ("greet", {"name": "Ada"}),
    ("greet-jwt", {}),
    ("conditional-greet", {"name": "Ada", "number": 5}),
    ("conditional-greet", {"name": "Ada", "number": 11}),
)


async def main(user: str) -> None:
    """List the tools as the user, then try every call."""
    url = f"http://localhost:{os.environ.get('PORT', '8000')}/mcp"
    async with Client(url, auth=mint(user)) as client:
        try:
            tools = await client.list_tools()
        except McpError as error:
            sys.exit(f"{user} may not list tools. {error.error.message}: {error.error.data}")
        print(f"{user} sees:", ", ".join(tool.name for tool in tools))
        for name, arguments in CALLS:
            try:
                answer = (await client.call_tool(name, arguments)).data
            except McpError as error:
                answer = f"{error.error.message}: {error.error.data}"
            print(f"{name} {arguments} -> {answer}")


if __name__ == "__main__":
    asyncio.run(main(sys.argv[1]))
