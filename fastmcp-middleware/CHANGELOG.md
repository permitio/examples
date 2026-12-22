# Changelog

## 0.2.0 (2026-12-22)

The library now lives in [permitio/examples](https://github.com/permitio/examples/tree/main/fastmcp-middleware).
[Upgrade from 0.1.x](https://github.com/permitio/examples/tree/main/fastmcp-middleware#upgrade-from-01x)
says what to change.

### Breaking changes

- FastMCP 4 and the Permit SDK 4 are required.
- `identity_mode` is `token` by default; it was `fixed`. The mode `source` is removed.
- Tool names keep their underscores, and characters that Permit keys can't hold are escaped, so each
  tool has its own action. `my_tool` was the action `my-tool` and is now `my_tool`.
- A request without a valid identity is refused. Permit was asked about the user `unknown` before.
- `jwt` mode needs a secret, accepts only `HS256` by default, doesn't mix shared secret and public
  key algorithms, and checks the token's audience.
- `header` mode needs a header other than `Authorization`.
- Lists hold only the tools, resources, templates and prompts the user may use. `filter_lists`
  turns this off.
- `bypassed_methods` also applies to tool calls.
- A tool call is refused when its arguments don't match the tool's input schema, like `"5"` for an
  integer, so that Permit and the tool see the same value.
- `completion/complete` also needs `read` on the prompt or resource template it completes.
- A tool argument named `tenant` no longer chooses the tenant when `tool_argument_prefix` is empty.
  Every request is checked in the Permit client's default tenant.
- `_extract_principal_info` is removed. A subclass that still has it raises `TypeError` when it is
  created. Use a FastMCP `TokenVerifier` with `identity_mode` `token`.
- In `jwt` mode, an `identity_header_regex` that isn't a valid pattern or has no group raises
  `ValueError` when the middleware is created.
- Removed: the global `SETTINGS`, the setting `known_methods`, the user attributes `type` and
  `header`, `permit_fastmcp.logger_config` and `permit_fastmcp.example_server`.

### Added

- `identity_mode` `token`: the user of the access token that FastMCP verified.
- The settings `filter_lists` and `identity_jwt_audience`, and the argument `settings`.
- Every MCP method can be granted in Permit, completion included.
- FastMCP's skill discovery asks Permit about each resource.
- Type information (`py.typed`).

### Fixed

- Clients of the current MCP protocol can connect.
- A refusal is the error `-32010`, `Unauthorized`.
- A tool call from an app's UI (`FastMCPApp`) is checked under the tool's listed name.
- Reading a resource and getting a prompt are checked as `read`, with the URI or the prompt's name.
- `resources/templates/list` is checked as `list` on the resources.
- `PERMIT_MCP_PERMIT_PDP_URL`, `PERMIT_MCP_PERMIT_API_KEY` and `PERMIT_MCP_ENABLE_AUDIT_LOGGING` are
  read, and an empty `bypass_methods` bypasses nothing.
- The attributes `tool_name` and `mcp_method` always describe the request itself.
- When the PDP can't be asked, the client gets a general message and the log has the details.
- A PDP that doesn't answer within 10 seconds refuses the request. It could take 300 seconds.
- The log names the MCP method.
- Unrelated variables in `.env` are ignored.
