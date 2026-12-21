# Identity harness

Ticket: PER-21759. A real FastMCP server on a local port, with the middleware, against a real PDP
container and the local Permit backend. Each test creates its own resources, roles, users and
rules under a random name, and deletes them when it ends.

| Test | What it proves | Status |
| --- | --- | --- |
| `test_token_mode_applies_the_policy_of_the_verified_user` (`auto`, `legacy`) | The subject of the token FastMCP verified is the Permit user: the call runs with the role and is refused without it, on both MCP protocols | never run |
| `test_token_mode_never_runs_a_tool_for_an_unverified_token` | A missing, forged or expired token, or one for another audience or issuer, gets HTTP 401 and no tool runs | never run |
| `test_token_mode_takes_the_user_from_the_configured_claim` | `identity_jwt_field` picks the user's key. A token without that claim, and a server without FastMCP auth, are refused | never run |
| `test_jwt_mode_accepts_only_a_token_it_can_verify` | A valid JWT follows the policy. A forged, unsigned or expired one, one with another algorithm or audience, a missing header and a malformed one are refused | never run |
| `test_header_mode_uses_only_the_configured_header` | The configured header names the user. Without it the call is refused, even with a bearer token | never run |
| `test_fixed_mode_ignores_what_the_caller_says` | Every caller is the configured user, whatever the request says | never run |
| `test_the_permit_client_decides_the_tenant` | A role counts only in the Permit client's default tenant, and a `tenant` tool argument doesn't change it | never run |
| `test_an_attribute_rule_decides_on_a_tool_argument` | An ABAC rule on `arg_amount` allows 100 and refuses 101 and a missing amount. The tool is hidden from the list but callable | never run |

## Run it

It needs Docker, the local Permit stack (its `permit-local` network included) and an environment of
its own, `fastmcp-mw-identity`. Put that environment's `PERMIT_API_KEY` in an env file outside the
repository, then:

```bash
harness/identity/run.sh <env-file>
```

The script starts the PDP as `fastmcp-mw-identity-pdp` on port 7941 (`PDP_PORT` in the env file
changes it), runs the tests and removes the container.
