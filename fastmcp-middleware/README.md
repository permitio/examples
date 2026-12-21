# permit-fastmcp

[Permit.io](https://www.permit.io) authorization for [FastMCP](https://gofastmcp.com) servers. The
middleware asks Permit before the server handles a request, and lists only the tools, resources and
prompts the user may use.

It needs Python 3.11 or later, FastMCP 4 and a running
[PDP](https://docs.permit.io/how-to/deploy/deploy-to-production).

```bash
pip install permit-fastmcp
```

```python
from fastmcp import FastMCP
from permit_fastmcp.middleware.middleware import PermitMcpMiddleware

mcp = FastMCP("My server", auth=verifier, middleware=[PermitMcpMiddleware()])
```

`verifier` is your FastMCP [token verifier](https://gofastmcp.com/servers/auth/token-verification).
Set `PERMIT_MCP_PERMIT_API_KEY` to your Permit environment's API key, and
`PERMIT_MCP_PERMIT_PDP_URL` if the PDP isn't at `http://localhost:7766`.

## How requests map to Permit

| Request                                      | Resource               | Action          |
| -------------------------------------------- | ---------------------- | --------------- |
| Call a tool                                  | `mcp_server`           | The tool's name |
| List tools                                   | `mcp_server_tools`     | `list`          |
| List resources or resource templates         | `mcp_server_resources` | `list`          |
| Read a resource                              | `mcp_server_resources` | `read`          |
| List prompts                                 | `mcp_server_prompts`   | `list`          |
| Get a prompt                                 | `mcp_server_prompts`   | `read`          |
| Any other method, such as `completion/complete` | `mcp_server_` and the part before the slash | The part after the slash |

## Development

```bash
uv sync
uv run pytest
```
