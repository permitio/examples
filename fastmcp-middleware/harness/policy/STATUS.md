# Policy harness status

A FastMCP server with the middleware, served over HTTP, against the harness's own PDP container and
a local Permit backend. Each test creates resources, a role and users under names of its own, waits
until the PDP has them, and deletes them at the end.

It needs Docker, the backend on `http://localhost:8000`, the `permit-local` Docker network with the
relays to it, and an environment used by nothing else. `PERMIT_API_KEY` is that environment's key and
`PDP_PORT` a free port. Run it from `fastmcp-middleware/` with both in an env file:

```bash
uv run --env-file <env file> pytest harness/policy
```

| Test | What it proves | Status |
| ---- | -------------- | ------ |
| `test_a_role_allows_only_its_own_tools[auto]` | On the current MCP protocol, a granted tool runs. Another tool is refused with `-32010` and never runs. | never run |
| `test_a_role_allows_only_its_own_tools[legacy]` | The same, on the protocol with an `initialize` handshake. | never run |
| `test_a_user_permit_does_not_know_is_refused_everything` | A signed-in user who isn't in Permit is refused tool calls, resource reads, prompts and every list. | never run |
| `test_reading_a_resource_needs_the_read_action` | `read` on `<server>_resources` allows a resource and a templated one. `list` alone doesn't. | never run |
| `test_getting_a_prompt_needs_the_read_action` | `read` on `<server>_prompts` allows a prompt. `list` alone doesn't. | never run |
| `test_a_list_holds_only_what_the_user_may_use` | The four lists leave out what the user can't use, through the PDP's bulk check. | never run |
| `test_a_list_needs_the_list_action` | A user who may use the entries but lacks `list` is refused all four lists. | never run |
| `test_similar_tool_names_are_separate_permissions` | Permit accepts the action keys of `my_tool`, `my-tool` and `my.tool`, and a grant for one doesn't cover the others. | never run |
| `test_changing_a_roles_permissions_takes_effect_on_an_open_connection` | Adding a permission to a role allows the next calls and removing it denies them, without a restart or a reconnect. | never run |
| `test_changing_a_users_role_takes_effect_on_an_open_connection` | The same when a role is assigned to the user and then unassigned. | never run |
