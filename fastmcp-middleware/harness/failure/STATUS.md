# Failure and packaging harness (PER-21759)

A real FastMCP server process with the middleware, a real PDP container and the local Permit
backend at `http://localhost:8000`. The tests have been collected, but never run.

| Test (in `test_failure.py`) | What it proves | Status |
| --- | --- | --- |
| `test_a_crashed_pdp_refuses_requests_until_it_is_back` (current and legacy protocol) | With the PDP killed, tool calls and lists get -32010 "authorization service unavailable", a new client can still connect, the log says why, and the same session works again once the PDP is back | never run |
| `test_a_frozen_pdp_refuses_requests_after_the_timeout` | With a PDP that accepts connections but never answers, a call is refused once the Permit client's `pdp_timeout` (3 s) is over, and works again afterwards | never run |
| `test_a_wrong_api_key_refuses_requests_and_is_not_logged` | An API key the PDP rejects refuses every request; the log has the PDP's status code and not the key | never run |
| `test_an_unknown_method_needs_a_grant_like_any_other` (current and legacy protocol) | `admin/reset` is denied without a grant on `<server>_admin:reset`; with one, FastMCP answers "Method not found" | never run |
| `test_concurrent_sessions_keep_their_own_user` | 20 HTTP sessions of two users, open at once on both protocols, each get only their own user's tools, answers and refusals | never run |
| `test_a_stdio_server_authorizes_its_fixed_user` (current and legacy protocol) | Over stdio with `identity_mode=fixed`, the granted tool runs, the other is hidden and refused, and logging doesn't break the protocol | never run |
| `test_a_stdio_server_in_token_mode_refuses_requests` | Over stdio in the default `token` mode, requests are refused with "no verified access token" and Permit isn't asked | never run |
| `test_the_installed_wheel_runs_the_example_server` | The built wheel holds only the package; installed alone in a new venv, it runs `example/server.py` over HTTP with a token from `example/mint_token.py`, and allows and denies as the policy says | never run |

## Running it

It needs Docker with the `permit-local` network and its relays, `uv`, network access to PyPI for
the wheel test, and the API key of a local Permit environment that nothing else uses, such as a
project named `fastmcp-mw-failure`. From `fastmcp-middleware/`, with `PERMIT_API_KEY` set to it:

```bash
uv run pytest harness/failure
```

Each test creates its own resources, roles and users, named `fastmcp_mw_<random>`, and deletes
them. The run creates one container, `fastmcp-mw-failure-pdp-<random>`, on a free port, and
removes it. A run that is killed can leave these behind.
