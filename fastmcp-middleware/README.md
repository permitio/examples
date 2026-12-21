# permit-fastmcp

[Permit.io](https://www.permit.io) authorization for [FastMCP](https://gofastmcp.com) servers. The
middleware asks Permit before the server handles a request, and lists only the tools, resources and
prompts the user may use. Who may do what is a policy in Permit, not code in your server.

```bash
pip install permit-fastmcp
```

It needs Python 3.11 or later, FastMCP 4 and a running
[PDP](https://docs.permit.io/how-to/deploy/deploy-to-production), Permit's policy decision point.
Upgrading from 0.1.x? Read [Upgrade from 0.1.x](#upgrade-from-01x) first.

## Quick start

```python
from fastmcp import FastMCP
from fastmcp.server.auth.providers.jwt import JWTVerifier
from permit_fastmcp.middleware.middleware import PermitMcpMiddleware

verifier = JWTVerifier(
    jwks_uri="https://auth.example.com/.well-known/jwks.json",
    issuer="https://auth.example.com/",
    audience="my-mcp-server",
)
mcp = FastMCP("My server", auth=verifier, middleware=[PermitMcpMiddleware()])


@mcp.tool
def greet(name: str) -> str:
    """Greet someone by name."""
    return f"Hello, {name}!"


if __name__ == "__main__":
    mcp.run(transport="http")
```

1. Set `PERMIT_MCP_PERMIT_API_KEY` to your Permit environment's API key, and
   `PERMIT_MCP_PERMIT_PDP_URL` if the PDP isn't at `http://localhost:7766`.
2. In Permit, create the resource `mcp_server` with the action `greet`, and the resource
   `mcp_server_tools` with the action `list`.
3. Give a role both permissions, and give the role to a user in the `default` tenant. The user's key
   is the `sub` claim of their token.

Until then every request is refused, except the handshake, `ping` and notifications.

## Run the example

[`example/`](https://github.com/permitio/examples/tree/main/fastmcp-middleware/example) is a server
with three tools, and a setup script that writes its policy to Permit. It needs
[uv](https://docs.astral.sh/uv/), Docker, and an API key of a Permit environment made for it.

| Tool                | Admin (alice) | Member (bob)                    |
| ------------------- | ------------- | ------------------------------- |
| `greet`             | Yes           | Yes                             |
| `greet-jwt`         | Yes           | No                              |
| `conditional-greet` | Yes           | Only when `number` is above 10  |

```bash
git clone https://github.com/permitio/examples.git
cd examples/fastmcp-middleware
cp .env.example .env    # then set PERMIT_MCP_PERMIT_API_KEY and DEMO_JWT_SECRET
docker compose up -d --wait
uv run --env-file .env python -m example.setup_permit
uv run --env-file .env python -m example.server
```

In a second terminal, make the same calls as each user:

```bash
uv run --env-file .env python -m example.client alice
uv run --env-file .env python -m example.client bob
```

```text
bob sees: greet
greet {'name': 'Ada'} -> Hello, Ada!
greet-jwt {} -> Unauthorized: denied by policy
conditional-greet {'name': 'Ada', 'number': 5} -> Unauthorized: denied by policy
conditional-greet {'name': 'Ada', 'number': 11} -> Hello, Ada! Your number is 11.
```

Bob can call `conditional-greet` but doesn't see it: see [Lists](#lists). FastMCP's client logs that
the tool isn't listed. To connect another MCP
client, use `http://localhost:8000/mcp` with a bearer token from
`uv run --env-file .env python example/mint_token.py bob`. `docker compose down` stops the PDP.

## How requests map to Permit

| Request                              | Resource                                    | Action                       | Attributes                                   |
| ------------------------------------ | ------------------------------------------- | ---------------------------- | -------------------------------------------- |
| Call a tool                          | `mcp_server`                                | The tool's name              | `tool_name`, and `arg_<name>` per argument   |
| List tools                           | `mcp_server_tools`                          | `list`                       |                                              |
| List resources or resource templates | `mcp_server_resources`                      | `list`                       |                                              |
| Read a resource                      | `mcp_server_resources`                      | `read`                       | `resource_uri`                               |
| List prompts                         | `mcp_server_prompts`                        | `list`                       |                                              |
| Get a prompt                         | `mcp_server_prompts`                        | `read`                       | `prompt_name`, `arguments`                   |
| Any other, like `completion/complete` | `mcp_server_` and the part before the slash | The part after the slash     |                                              |

- Every query also has the attribute `mcp_method`. All but tool calls have `resource_type`, the part
  of the resource after `mcp_server_`.
- `completion/complete` also needs `read` on the prompt or resource template it completes, asked as
  above with the prompt's name or the URI template.
- `mcp_server` is the setting `mcp_server_name`. Give each server its own name when several share a
  Permit environment.
- A tool name made of letters, digits, `_` and `-` is the action as it is. Any other character
  becomes `_x<hex code>_`, because Permit keys can't hold it: `my.tool` is `my_x2E_tool`.
  `generate_action_from_tool_name` in `permit_fastmcp.middleware.utils` returns the action of any
  name.
- An app's UI (`FastMCPApp`) calls its tools as `__<hash>_<name>`. They are checked under the name
  that the tools list shows, like `save`. If several apps have a tool with that name and no
  namespace, only the listed one is `save`: give each app a namespace.
- Add the middleware to the outermost server. A server mounted with `namespace="crm"` then has
  actions like `crm_save`. On a mounted server the middleware still refuses, but the parent turns a
  refused tool call into a tool error without the code `-32010`, and a refused list into one without
  that server's entries, also when the PDP is down.
- The tenant is Permit's `default`. For another one, pass a client:
  `PermitMcpMiddleware(Permit(token=..., pdp=..., multi_tenancy={"default_tenant": "acme"}))`.

### Lists

A user who has the `list` action gets the entries they may use, and nothing else. Grant `list` on
`mcp_server_tools` along with the tools: FastMCP's own client lists the tools after a call, so
without it the tool runs and the client still reports `Unauthorized`.

There are no arguments yet when tools are listed. A tool that the policy allows only for some
arguments is therefore left out of the list, although the user can call it. Set `filter_lists` to
`false` to list everything; calls are still checked.

A resource template is checked with its URI template, like `notes://{id}`, as `resource_uri`. A rule
on a concrete URI hides the template from the list, but matching reads still work.

Bypassing a list method shows the whole list. Bypassing `tools/call`, `resources/read` or
`prompts/get` also shows all of those entries, once the user has the `list` action.

## Rules on tool arguments (ABAC)

Each argument reaches Permit as the resource attribute `arg_<name>`. To allow a tool only for some
values:

1. Add the attribute to the resource `mcp_server`, for example `arg_number` of type number.
2. Create a dynamic resource (a resource set) on `mcp_server` with the condition
   `resource.arg_number` greater than 10.
3. Allow the tool's action on that set instead of on `mcp_server`.

[`example/setup_permit.py`](https://github.com/permitio/examples/blob/main/fastmcp-middleware/example/setup_permit.py)
does this through the Permit API. These rules need a PDP you run: the
[Cloud PDP](https://docs.permit.io/concepts/pdp/cloud-pdp-capabilities) doesn't evaluate attributes.

All of a call's arguments go to the PDP, any secrets among them included.

FastMCP converts arguments by default, so a tool would get the number 5 where Permit was asked about
the string `"5"`. The middleware therefore refuses a call whose arguments don't match the tool's
input schema, with a tool error that names the argument. A rule still sees what the client sent, not
what the tool makes of it. Where the schema accepts several spellings of one value, the rule must
cover them all: a `Decimal` parameter also accepts `"5"`, and a validator may trim or lowercase a
string. Use `int` or `float` for the numbers you write rules on.

## Who the user is

`identity_mode` says where the user's key comes from.

| Mode              | The user's key                                                                                     |
| ----------------- | -------------------------------------------------------------------------------------------------- |
| `token` (default) | A claim of the access token that FastMCP's `auth` verified. Works with every FastMCP auth provider. |
| `jwt`             | A claim of a JWT the middleware verifies itself, with `identity_jwt_secret`                         |
| `header`          | The value of the request header `identity_header`                                                   |
| `fixed`           | Always `identity_fixed_value`. For stdio servers, which have no token.                              |

- The claim is `sub` unless you set `identity_jwt_field`. In `token` and `jwt` modes the token's
  claims are also sent, as the user attribute `jwt`.
- `jwt` checks the signature, the expiry if there is one, and the audience: a token that has an
  `aud` claim is refused unless `identity_jwt_audience` matches it. It doesn't check the issuer or
  fetch keys. Use `token` mode with FastMCP's `JWTVerifier` for that.
- `header` trusts the header. Use it only behind a proxy that sets the header on every request and
  overwrites what the client sent.

## When a request is refused

The client gets the JSON-RPC error `-32010`, `Unauthorized`. Its `data` is one of:

| `data`                              | Meaning                                                    |
| ----------------------------------- | ---------------------------------------------------------- |
| `denied by policy`                  | Permit said no                                             |
| `authorization service unavailable` | The PDP didn't answer, or not within 10 seconds. The reason is in the server's log. |
| `no verified access token`          | `token` mode, and the server has no `auth` or uses stdio   |
| `the token names no user`           | The claim `identity_jwt_field` is missing, empty, or neither text nor a whole number |
| `no identity header`                | `jwt` or `header` mode, and the header is missing          |
| `malformed identity header`         | The header doesn't match `identity_header_regex`           |
| `invalid token`                     | The JWT's signature, expiry or audience is wrong, or `identity_jwt_secret` or `jwt_algorithms` doesn't fit it. The reason is in the server's log. |

A tool call that Permit allows but whose arguments don't match the tool's input schema gets a tool
error instead ([why](#rules-on-tool-arguments-abac)).

In `token` mode, code that uses the server without a request has no token and is refused, such as
`await mcp.list_tools()` and the command `fastmcp inspect`. In code, pass `run_middleware=False`. To
inspect a server, turn the checks off for that one command (this has no effect if your code passes
`bypass_methods` or `settings`):

```bash
PERMIT_MCP_BYPASSED_METHODS='["*"]' fastmcp inspect server.py
```

Nothing is allowed when Permit can't be asked, and Permit isn't asked when there is no user.
Invalid settings raise `ValueError` when the middleware is created. A key or an algorithm that
doesn't fit your tokens shows only when a token arrives, as `invalid token`.

Decisions are logged by the logger `permit_fastmcp.middleware`: denials as `WARNING`, the rest as
`INFO`, which Python hides until you configure logging. Each line names the user, the resource and
the action, which is where to look when a request is denied and you don't see why.

## Settings

Set the environment variable `PERMIT_MCP_<NAME>`, in capitals, or the same line in a `.env` file in
the working directory. Lists are JSON. To set them in code, pass
`PermitMcpMiddleware(settings=Settings(...))`, with `Settings` from
`permit_fastmcp.middleware.config`.

| Setting                            | Default                                                       | What it does                                                                     |
| ---------------------------------- | ------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `permit_api_key`                   |                                                               | The Permit environment's API key. Required unless you pass a client.             |
| `permit_pdp_url`                   | `http://localhost:7766`                                       | The PDP's address                                                                |
| `mcp_server_name`                  | `mcp_server`                                                  | The resource of tool calls. The variable is `PERMIT_MCP_MCP_SERVER_NAME`.        |
| `prefix_resource_with_server_name` | `true`                                                        | Whether the other resources start with `mcp_server_name`                         |
| `resource_prefix`                  | `mcp_`                                                        | What they start with otherwise                                                   |
| `action_prefix`                    |                                                               | Added to every action except tool names                                          |
| `bypassed_methods`                 | `["initialize", "server/discover", "ping", "notifications/*"]` | Methods that aren't checked. `*` matches any text.                               |
| `filter_lists`                     | `true`                                                        | Whether lists leave out what the user may not use                                |
| `flatten_tool_arguments`           | `true`                                                        | Whether each argument is its own attribute. Otherwise they are all in `arguments`. |
| `tool_argument_prefix`             | `arg_`                                                        | What those attributes start with                                                 |
| `identity_mode`                    | `token`                                                       | `token`, `jwt`, `header` or `fixed`                                              |
| `identity_jwt_field`               | `sub`                                                         | The claim with the user's key (`token`, `jwt`)                                   |
| `identity_header`                  | `Authorization`                                               | The header to read (`jwt`, `header`). `header` mode needs another one.           |
| `identity_header_regex`            | `[Bb]earer (.+)`                                              | Matched from the start of the header. Its first group is the JWT (`jwt`).        |
| `identity_jwt_secret`              |                                                               | The shared secret or the public key (`jwt`, required)                            |
| `identity_jwt_audience`            |                                                               | The audience the token must have (`jwt`)                                         |
| `jwt_algorithms`                   | `["HS256"]`                                                   | The accepted algorithms: all shared secret or all public key (`jwt`)             |
| `identity_fixed_value`             | `client`                                                      | The user's key (`fixed`)                                                         |
| `enable_audit_logging`             | `true`                                                        | Whether decisions are logged                                                     |

To wait longer or shorter than 10 seconds for the PDP, pass a client:
`PermitMcpMiddleware(Permit(token=..., pdp=..., pdp_timeout=3))`.

The arguments `permit_client`, `permit_api_key`, `permit_pdp_url`, `bypass_methods` and
`enable_audit_logging` of `PermitMcpMiddleware` win over the settings.

## Upgrade from 0.1.x

1. **Update FastMCP to 4 and the Permit SDK to 4.** Both are required.
2. **Choose the identity mode.** The default is now `token`; it was `fixed`. For the old behaviour
   set `PERMIT_MCP_IDENTITY_MODE=fixed`. The mode `source` is gone.
3. **Rename actions in Permit.** Underscores in tool names are kept: the tool `my_tool` was the
   action `my-tool` and is now `my_tool`. Other characters are escaped
   ([how](#how-requests-map-to-permit)). Until the new action is granted, the calls are denied.
4. **Grant `read` on resources and prompts.** It is asked with the action `read` and the URI or the
   prompt's name, which no policy could match before.
5. **Check `jwt` mode.** It needs a secret. Only `HS256` is accepted by default, and shared secret
   and public key algorithms can't be mixed. Set `identity_jwt_audience` if your tokens have an
   `aud` claim.
6. **Check `header` mode.** Set `identity_header` to a header other than `Authorization`.
7. **Review `bypassed_methods`.** It now also applies to `tools/call`, so `tools/*` skips the check
   on every tool. Keep `server/discover` in your own list, or clients can't connect.
8. **Check what clients send.** Arguments must match the tool's input schema: `"5"` for an integer is
   refused, where FastMCP used to convert it. Users of `completion/complete` also need `read` on the
   prompt or template.
9. **Check the tenant** if `tool_argument_prefix` is empty. A tool argument named `tenant` no longer
   chooses the tenant that is checked: every request is checked in the client's default tenant
   ([how to set it](#how-requests-map-to-permit)). The argument is still sent as the attribute
   `tenant`, which a rule can use.
10. **Replace an overridden `_extract_principal_info`.** It is no longer called, and a subclass that
    has it raises `TypeError` when it is created. Put the logic in `verify_token` of a FastMCP
    `TokenVerifier`, return the user's key as the claim `sub`, and use the `token` mode.
11. **Replace removed code.** The global `SETTINGS` is now the `settings=` argument. The setting
    `known_methods`, the user attributes `type` and `header`, `permit_fastmcp.logger_config` and the
    packaged example server are gone.

Requests without a valid identity are now refused, where 0.1.x asked Permit about a user named
`unknown`. Lists are filtered. The full list is in the
[changelog](https://github.com/permitio/examples/blob/main/fastmcp-middleware/CHANGELOG.md).

## Development

```bash
uv sync
uv run ruff format --check . && uv run ruff check . && uv run ty check
uv run pytest
```

## License

Apache-2.0. See [LICENSE](https://github.com/permitio/examples/blob/main/fastmcp-middleware/LICENSE).
First published in [permitio/permit-fastmcp](https://github.com/permitio/permit-fastmcp).
