# TinyTodo with OPAL and Cedar Agent

![The TinyTodo CLI: andrew creates a list and shares it with the interns, aaron may read it but not change it, and kesha may not read it](images/tinytodo-tutorial.png)

TinyTodo is a small task-list app whose permissions are [Cedar](https://www.cedarpolicy.com)
policies. Users create lists, add tasks and share lists with other users and teams, as readers or
editors. Here its server asks a [Cedar Agent](https://github.com/permitio/cedar-agent) before every
command, and [OPAL](https://github.com/permitio/opal) keeps the agent's policies and data up to
date:

- **Policies** are the Cedar files in `policy/`, committed to a git server that runs inside the
  stack. Add, change or delete a file and the agent has the change within about 15 seconds, with no
  restart.
- **Data** is TinyTodo’s users, teams and lists, as Cedar entities. Whenever a list, a task or a
  share changes, the server tells the OPAL server, and the OPAL client fetches the new entities into
  the agent.
- **The server** is Rust ([warp](https://github.com/seanmonstar/warp)); **the CLI** is a Python
  module you use from the interactive interpreter.

[TUTORIAL.md](TUTORIAL.md) is the Cedar team's walkthrough of the app and its policies, with the
steps that differ here updated. Everything here is open source; there is no Permit.io account or
API key involved.

```mermaid
flowchart LR
  policy["policy/*.cedar"] -->|commit| repo[policy-repo<br/>git server]
  repo -->|poll every 10 s| server[OPAL server]
  server -->|policy and data updates| client[OPAL client]
  client -->|policies and entities| agent[Cedar Agent :8180]
  cli[client/tinytodo.py] -->|HTTP| todo[TinyTodo server :8080]
  todo -->|is_authorized| agent
  todo -->|entities changed| server
  client -->|fetch entities| todo
```

## Run it

You need Docker with Compose, and [uv](https://docs.astral.sh/uv/) for the CLI.

```sh
git clone https://github.com/permitio/examples.git
cd examples/opal-cedar-tinytodo
docker compose up --build --wait
cd client
uv run python -i tinytodo.py
```

Then follow the session in the picture above, or the [tutorial](TUTORIAL.md#running-tinytodo).

| Service       | URL                     | What it is                                                     |
| ------------- | ----------------------- | -------------------------------------------------------------- |
| `tinytodo`    | <http://localhost:8080> | The TinyTodo server; the CLI talks to it                       |
| `cedar_agent` | <http://localhost:8180> | The Cedar Agent's REST API, documented at `/rapidoc`           |
| `opal_server` | <http://localhost:7002> | The OPAL server                                                |
| `opal_client` | <http://localhost:7766> | The OPAL client                                                |

Every port is bound to `127.0.0.1`. If one is taken, set `TINYTODO_PORT`, `CEDAR_AGENT_PORT`,
`OPAL_SERVER_PORT` or `OPAL_CLIENT_PORT` before `docker compose up`, and `TINYTODO_URL` (for example
`http://localhost:18080`) before starting the CLI.

Stop it with `docker compose down -v`. TinyTodo keeps its lists in memory, so they go with it.

## Change a policy without a restart

`policy/` holds policies 0 to 3 from the tutorial, one per file: the Cedar agent keeps one policy
per id, and OPAL uses the file name as the id. `policy-extras/` holds the tutorial's two extensions.
Copy policy 5 into `policy/` and interns may no longer create lists:

```sh
cp policy-extras/5-interns-may-not-create-lists.cedar policy/
```

That is all: the `policy-repo` service commits the change within a few seconds, the OPAL server sees
the commit on its next poll (every 10 seconds), and the OPAL client loads the policy into the agent.
`docker compose logs -f policy-repo opal_server opal_client` shows each step, and
<http://localhost:8180/v1/policies> lists what the agent has.

![aaron, an intern, creates a list; policy 5 is copied into policy/; aaron is denied, kesha is not; the file is removed and aaron may create lists again](images/opal-policy-update.png)

Delete the file to go back; OPAL removes the policy from the agent the same way. Policy 4,
`policy-extras/4-admins-do-anything.cedar`, lets `emina`, an admin, read and change any list.

## How it works

| Path                              | What it holds                                                            |
| --------------------------------- | ------------------------------------------------------------------------ |
| `policy/`                         | The Cedar policies OPAL serves, one per file                             |
| `policy-extras/`                  | Policies 4 and 5 from the tutorial, to copy into `policy/`               |
| `server/`                         | The TinyTodo server (Rust), its schema and its users and teams           |
| `server/tinytodo.cedarschema.json`| The Cedar schema; the agent validates policies and entities against it  |
| `server/entities.json`            | The users and teams TinyTodo starts with                                 |
| `client/`                         | The CLI, `tinytodo.py`, with unit tests and end-to-end tests             |
| `policy-repo/`                    | The git server: commits `policy/` whenever it changes, serves it over `git://` |
| `docker-compose.yml`              | The stack; the OPAL server's environment says where policy and data come from |
| `TUTORIAL.md`                     | The Cedar team's tutorial, with this folder's steps                      |

Every command reaches `server/src/context.rs`, which asks the agent
(`POST /v1/is_authorized`, in `server/src/agent.rs`) whether the user may take the action on the
list or on the app, and answers 403 if the agent says `Deny`. When a command changes a list, a
task or a share, the server posts a data update to the OPAL server (`POST /data/config`) naming its
own `/api/entities/get` URL, and the OPAL client fetches the entities from there into the agent.
The server also does this at start-up, and the OPAL server's `OPAL_DATA_CONFIG_SOURCES` points to
the same URL, so a client that starts later gets the data too.

The server fails closed: if the agent can't be reached, or answers with neither `Allow` nor `Deny`,
the command gets 503 and the server logs why. A decision made right after a change may still see the
previous entities, until OPAL has delivered them (usually within a second).

The policy repository runs inside the stack so the example needs no GitHub account or SSH key. In
production OPAL tracks your own repository, ideally with a webhook instead of polling; see
[Track a Git repo](https://docs.opal.ac/tutorials/track_a_git_repo).

## Tests

From `server/` (Rust, through `rustup`, which reads `rust-toolchain.toml`):

```sh
cargo fmt --check
cargo clippy --all-targets --all-features -- -D warnings
cargo test          # the API with a fake agent and OPAL server; every policy against the schema
cargo deny check    # advisories, licenses and sources, with cargo-deny
```

From `client/` ([uv](https://docs.astral.sh/uv/)):

```sh
uv run ruff format --check . && uv run ruff check . && uv run ty check
uv run pytest           # unit tests, with a fake server
uv run pytest -m e2e    # against the stack: the tutorial, then policies 4 and 5 through OPAL
```

The end-to-end tests copy policies 4 and 5 into `policy/`, wait until the agent has them, check the
decisions change, and delete the files again. CI runs all of these
(`.github/workflows/opal-cedar-tinytodo.yaml`).

## What changed from the original repository

This example was [permitio/tinytodo](https://github.com/permitio/tinytodo), in which
[Oded BD](https://github.com/obsd) and [Gabriel Manor](https://github.com/gemanor) adapted
the Cedar team's [TinyTodo](https://github.com/cedar-policy/cedar-examples/tree/main/tinytodo) to
OPAL and Cedar Agent. Moving it here:

- runs the whole stack from one Compose file, with pinned images (OPAL 0.9.9, Cedar Agent 0.2.2,
  Rust 1.100.1, Debian trixie), and serves `policy/` from a git server inside the stack instead of
  an external repository;
- moves the server to cedar-policy 4 and warp 0.4, makes every handler async (the original made
  blocking HTTP calls inside the async runtime), and removes unused crates and a policy-file watcher
  that nothing used;
- answers a denied command with 403 and other errors with 404, 503 or 500, where the original
  answered 200 with an error body, and reads the agent, OPAL and port settings from the environment
  instead of hard-coded addresses;
- fixes the schema, which named the share action `EditShares` where the code used `EditShare`, and
  required a user attribute that no user had;
- gives a new task the next free id (the original reused ids after a delete), and removes a deleted
  list's reader and editor teams and their memberships;
- splits the policies into one file each, since the agent refuses a file with several, and moves
  policies 4 and 5 into `policy-extras/`;
- fixes the CLI's team names, its error handling and its UID parsing, and drops its start and stop
  commands, since Compose runs the server;
- includes the build fixes from [takumiSudo](https://github.com/takumiSudo)'s
  [permitio/tinytodo#3](https://github.com/permitio/tinytodo/pull/3);
- adds the tests and CI.

## License

Apache-2.0, as the original; see [LICENSE](LICENSE) and [NOTICE](NOTICE). TinyTodo is
© Amazon.com, Inc. or its affiliates, from
[cedar-policy/cedar-examples](https://github.com/cedar-policy/cedar-examples).
