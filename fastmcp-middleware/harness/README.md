# Live harness

A real FastMCP server with the middleware, a real PDP container (`permitio/pdp-v2:0.9.17`) and a
local Permit backend. The unit tests in `tests/` use a fake Permit client; this covers what they
can't. It isn't part of the package and CI doesn't run it. Ticket: PER-21759.

## Run it

It needs Docker, [uv](https://docs.astral.sh/uv/), and a local Permit backend at
`http://localhost:8000` with its Docker network `permit-local`. Use Permit environments that
nothing else uses: the tests write policy to them. For each part, put the environment's
`PERMIT_API_KEY` and a free `PDP_PORT` in an env file outside the repository. Then, in
`fastmcp-middleware/`:

```bash
uv run --env-file <env file> pytest harness/policy
harness/identity/run.sh <env file>
uv run --env-file <env file> pytest harness/failure
```

Run the parts one after another. The local backend accepts few connections at once and answers 503
beyond that, which fails a test while it writes its policy; run that part again.

Each part starts its own PDP container, named `fastmcp-mw-<part>-pdp`, and removes it. Each test
creates its resources, roles and users under a random name, and deletes them. A run that is killed
can leave these behind.

The failure part picks its own port, adds a random suffix to its container's name, and needs PyPI
for the wheel test.

## Results

| Part | Test | What it proves | Status |
| ---- | ---- | -------------- | ------ |
| policy | `test_a_role_allows_only_its_own_tools[auto]` | On the current MCP protocol, a granted tool runs. Another tool is refused with `-32010` and never runs. | passed, 2026-12-22 |
| policy | `test_a_role_allows_only_its_own_tools[legacy]` | The same, on the protocol with an `initialize` handshake. | passed, 2026-12-22 |
| policy | `test_a_user_permit_does_not_know_is_refused_everything` | A signed-in user who isn't in Permit is refused tool calls, resource reads, prompts and every list. | passed, 2026-12-22 |
| policy | `test_reading_a_resource_needs_the_read_action` | `read` on `<server>_resources` allows a resource and a templated one. `list` alone doesn't. | passed, 2026-12-22 |
| policy | `test_getting_a_prompt_needs_the_read_action` | `read` on `<server>_prompts` allows a prompt. `list` alone doesn't. | passed, 2026-12-22 |
| policy | `test_a_completion_needs_the_read_action_on_what_it_completes` | `complete` alone gives no values for a prompt or a resource template: `read` on it is needed too. `read` alone isn't enough either. | passed, 2026-12-22 |
| policy | `test_a_list_holds_only_what_the_user_may_use` | The four lists leave out what the user can't use, through the PDP's bulk check. | passed, 2026-12-22 |
| policy | `test_a_list_needs_the_list_action` | A user who may use the entries but lacks `list` is refused all four lists. | passed, 2026-12-22 |
| policy | `test_similar_tool_names_are_separate_permissions` | Permit accepts the action keys of `my_tool`, `my-tool` and `my.tool`, and a grant for one doesn't cover the others. | passed, 2026-12-22 |
| policy | `test_changing_a_roles_permissions_takes_effect_on_an_open_connection` | Adding a permission to a role allows the next calls and removing it denies them, without a restart or a reconnect. | passed, 2026-12-22 |
| policy | `test_changing_a_users_role_takes_effect_on_an_open_connection` | The same when a role is assigned to the user and then unassigned. | passed, 2026-12-22 |
| identity | `test_token_mode_applies_the_policy_of_the_verified_user[auto]` | The subject of the token FastMCP verified is the Permit user: the call runs with the role and is refused without it. | passed, 2026-12-22 |
| identity | `test_token_mode_applies_the_policy_of_the_verified_user[legacy]` | The same, on the protocol with an `initialize` handshake. | passed, 2026-12-22 |
| identity | `test_token_mode_never_runs_a_tool_for_an_unverified_token` | A missing, forged or expired token, or one for another audience or issuer, gets HTTP 401 and no tool runs. | passed, 2026-12-22 |
| identity | `test_token_mode_takes_the_user_from_the_configured_claim` | `identity_jwt_field` picks the user's key. A token without that claim, and a server without FastMCP auth, are refused. | passed, 2026-12-22 |
| identity | `test_jwt_mode_accepts_only_a_token_it_can_verify` | A valid JWT follows the policy. A forged, unsigned or expired one, one with another algorithm or audience, a missing header and a malformed one are refused. | passed, 2026-12-22 |
| identity | `test_header_mode_uses_only_the_configured_header` | The configured header names the user. Without it the call is refused, even with a bearer token. | passed, 2026-12-22 |
| identity | `test_fixed_mode_ignores_what_the_caller_says` | Every caller is the configured user, whatever the request says. | passed, 2026-12-22 |
| identity | `test_the_permit_client_decides_the_tenant` | A role counts only in the Permit client's default tenant, and a `tenant` tool argument doesn't change it. | passed, 2026-12-22 |
| identity | `test_an_attribute_rule_decides_on_a_tool_argument` | An ABAC rule on `arg_amount` allows 100 and refuses 101 and a missing amount. The tool is hidden from the list but callable. | passed, 2026-12-22 |
| identity | `test_a_number_sent_as_text_does_not_pass_an_attribute_rule` | The PDP allows the text `"5"` under the rule "greater than 10", and the middleware still refuses the call before the tool runs. | passed, 2026-12-22 |
| failure | `test_a_crashed_pdp_refuses_requests_until_it_is_back[auto]` | With the PDP killed, tool calls and lists get `-32010` "authorization service unavailable", a new client can still connect, the log says why, and the same session works again once the PDP is back. | passed, 2026-12-22 |
| failure | `test_a_crashed_pdp_refuses_requests_until_it_is_back[legacy]` | The same, on the protocol with an `initialize` handshake. | passed, 2026-12-22 |
| failure | `test_a_frozen_pdp_refuses_requests_after_the_timeout` | With a PDP that accepts connections but never answers, a call is refused after the middleware's 10 seconds, and works again afterwards. | passed, 2026-12-22 |
| failure | `test_a_wrong_api_key_refuses_requests_and_is_not_logged` | An API key the PDP rejects refuses every request. The log has the PDP's status code and not the key. | passed, 2026-12-22 |
| failure | `test_an_unknown_method_needs_a_grant_like_any_other[auto]` | `admin/reset` is denied without a grant on `<server>_admin:reset`. With one, FastMCP answers "Method not found". | passed, 2026-12-22 |
| failure | `test_an_unknown_method_needs_a_grant_like_any_other[legacy]` | The same, on the protocol with an `initialize` handshake. | passed, 2026-12-22 |
| failure | `test_concurrent_sessions_keep_their_own_user` | 20 HTTP sessions of two users, open at once on both protocols, each get only their own user's tools, answers and refusals. | passed, 2026-12-22 |
| failure | `test_a_stdio_server_authorizes_its_fixed_user[auto]` | Over stdio with `identity_mode=fixed`, the granted tool runs, the other is hidden and refused, and logging doesn't break the protocol. | passed, 2026-12-22 |
| failure | `test_a_stdio_server_authorizes_its_fixed_user[legacy]` | The same, on the protocol with an `initialize` handshake. | passed, 2026-12-22 |
| failure | `test_a_stdio_server_in_token_mode_refuses_requests` | Over stdio in the default `token` mode, requests are refused with "no verified access token" and Permit isn't asked. | passed, 2026-12-22 |
| failure | `test_the_installed_wheel_runs_the_example_server` | The built wheel, installed alone in a new venv, runs `example/server.py` over HTTP with a token from `example/mint_token.py`, and allows and denies as the policy says. | passed, 2026-12-22 |
