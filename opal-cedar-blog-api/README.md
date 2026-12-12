# Blog API with Cedar and OPAL

![The blog API page: requests as each user, every user and request, and the Cedar policies OPAL loaded](screenshots/blog-api-rbac.png)

A complete open-source authorization system for a small blog API, all in Docker Compose:

- **Policies** are [Cedar](https://www.cedarpolicy.com) files in `policy/`, committed to a git
  server that runs inside the stack.
- **Data** (users, their roles and karma) is Cedar entities in `data/data.json`, served over HTTP.
- **[OPAL](https://github.com/permitio/opal)** tracks the policy repository and the data source, and
  keeps every OPAL client up to date.
- **[Cedar Agent](https://github.com/permitio/cedar-agent)**, run by the OPAL client, makes the
  decisions.
- **Two blog APIs**, one in Node.js (Express) and one in Python (Flask), ask the agent before every
  route. Change a policy and both enforce the change, without a restart or a code change.

It is the code of the blog post
[Scaling Authorization with Cedar and OPAL](https://www.permit.io/blog/scaling-authorization-with-cedar-and-opal).
There is no Permit.io account or API key involved: everything here is open source.

```mermaid
flowchart LR
  policy["policy/*.cedar"] -->|commit| repo[policy-repo<br/>git server]
  data["data/data.json"] --> nginx[data<br/>nginx]
  repo -->|poll every 10 s| server[OPAL server]
  server -->|policy and data updates| client[OPAL client<br/>+ Cedar Agent :8180]
  nginx -->|fetch entities| client
  node[Node.js API :3000] -->|is_authorized| client
  python[Python API :3001] -->|is_authorized| client
```

## Run it

You need Docker with Compose.

```sh
git clone https://github.com/permitio/examples.git
cd examples/opal-cedar-blog-api
docker compose up --build --wait
```

Then open <http://localhost:3000>. The page sends requests to the Node.js API as any of the four
users, runs every user against every request, and shows the policies OPAL loaded into the agent.

| Service       | URL                     | What it is                                         |
| ------------- | ----------------------- | -------------------------------------------------- |
| `node`        | <http://localhost:3000> | The blog API in Express, with the page above       |
| `python`      | <http://localhost:3001> | The same blog API in Flask                         |
| `opal_client` | <http://localhost:8180> | The Cedar Agent's REST API (`POST /v1/is_authorized`) |
| `opal_server` | <http://localhost:7002> | The OPAL server                                    |

Every port is bound to `127.0.0.1`. If one is taken, set `NODE_APP_PORT`, `PYTHON_APP_PORT`,
`CEDAR_AGENT_PORT`, `OPAL_SERVER_PORT` or `OPAL_CLIENT_PORT` before `docker compose up`.

Stop it with `docker compose down -v`.

## Follow the blog post

### Query the decision point

A writer may not delete an article, but may post one:

```sh
curl -X POST http://localhost:8180/v1/is_authorized \
  -H 'Content-Type: application/json' \
  -d '{"principal":"User::\"writer@blog.app\"","action":"Action::\"delete\"","resource":"ResourceType::\"article\""}'
# {"decision":"Deny",...}

curl -X POST http://localhost:8180/v1/is_authorized \
  -H 'Content-Type: application/json' \
  -d '{"principal":"User::\"writer@blog.app\"","action":"Action::\"post\"","resource":"ResourceType::\"article\""}'
# {"decision":"Allow",...}
```

### Enforce permissions in the Node.js and Python APIs

Both APIs take the user from the `user` header, the action from the HTTP method and the resource
type from the first path segment, and send the JSON body as the Cedar context
(`applications/node/src/authorization.ts`, `applications/python/authorization.py`). Use port 3000
for Node.js and 3001 for Python:

```sh
curl -X POST http://localhost:3000/article/2 -H 'user: writer@blog.app'   # Article created
curl -X POST http://localhost:3000/article/2 -H 'user: user@blog.app'     # Access Denied (403)
curl -X POST http://localhost:3001/article/2 -H 'user: writer@blog.app'   # Article created
curl -X POST http://localhost:3001/article/2 -H 'user: user@blog.app'     # Access Denied (403)
```

### Change the policy: writers need karma to publish

`data/data.json` already gives each writer a `karma` attribute: `senior_writer@blog.app` has 2000 and
`writer@blog.app` has 500. Add the rule from the post to `policy/writer.cedar`, after the `permit(...)`
and before its `;`:

```cedar
permit(
    principal in Role::"writer",
    action in [Action::"post", Action::"put"],
    resource in ResourceType::"article"
) when { principal.karma > 1000 || (context has published && context.published == false) };
```

Save the file. That is all: the `policy-repo` service commits the change within a few seconds, the
OPAL server sees the commit on its next poll (every 10 seconds), and the OPAL client loads the new
policy into the agent. `docker compose logs -f policy-repo opal_server opal_client` shows each step.

![The policy change committed, picked up by the OPAL server and delivered to the client, then a denied and an allowed request](screenshots/opal-policy-update.png)

Now a writer with 500 karma may post a draft but not a published article, and a senior writer may
post either, in both APIs:

```sh
curl -X POST http://localhost:3001/article/2 -H 'user: senior_writer@blog.app' \
  -H 'Content-Type: application/json' -d '{"published": true}'    # Article created
curl -X POST http://localhost:3001/article/2 -H 'user: writer@blog.app' \
  -H 'Content-Type: application/json' -d '{"published": true}'    # Access Denied (403)
curl -X POST http://localhost:3001/article/2 -H 'user: writer@blog.app' \
  -H 'Content-Type: application/json' -d '{"published": false}'   # Article created
```

![The page after the change: the writer is denied publishing, and writer.cedar shows the karma condition](screenshots/blog-api-karma-rule.png)

Undo the edit to go back to plain RBAC; OPAL delivers that the same way.

## How it works

| Path                       | What it holds                                                               |
| -------------------------- | --------------------------------------------------------------------------- |
| `policy/`                  | The Cedar policies: admins do anything, writers post and put, everyone gets |
| `data/data.json`           | The Cedar entities: users with their roles and karma, roles, actions        |
| `policy-repo/`             | The git server: commits `policy/` whenever it changes and serves it over `git://` |
| `docker-compose.yml`       | The stack; the OPAL server's environment says where policy and data come from |
| `applications/node/`       | The Express API and its page, with vitest unit tests and a Playwright smoke test |
| `applications/python/`     | The Flask API, with pytest tests                                            |
| `scripts/e2e.sh`           | The end-to-end check CI runs against the stack                             |

The policy repository runs inside the stack so the example needs no GitHub account or SSH key. In
production OPAL tracks your own repository, ideally with a webhook instead of polling; see
[Track a Git repo](https://docs.opal.ac/tutorials/track_a_git_repo). The stack runs one OPAL server
worker and one client; to run more, give the server a broadcast channel and scale the clients as
sidecars of your services.

Both APIs fail closed: a request without a `user` header gets 401, and if the agent can't be reached
or doesn't answer with a decision, the API answers 503 and logs why. The Node.js API also limits
each client IP to 300 requests a minute.

## Tests

From `applications/node` (Node 24 and pnpm, which `corepack enable` provides):

```sh
pnpm install
pnpm lint    # oxlint, oxfmt and strict TypeScript
pnpm test    # vitest, with a fake Cedar agent
```

From `applications/python` ([uv](https://docs.astral.sh/uv/)):

```sh
uv run ruff format --check . && uv run ruff check . && uv run ty check
uv run pytest
```

Against the running stack (`docker compose up --build --wait` first), from this folder:

```sh
scripts/e2e.sh                                         # the post's requests, then the karma rule through OPAL
pnpm --dir applications/node exec playwright install chromium
pnpm --dir applications/node test:e2e                  # Playwright smoke test of the page
```

`scripts/e2e.sh` edits `policy/writer.cedar`, waits until OPAL has delivered the change to the agent,
checks the new decisions in both APIs, and restores the file. CI runs all of these
(`.github/workflows/opal-cedar-blog-api.yaml`).

## What changed from the original repository

This example was [permitio/opal-cedar](https://github.com/permitio/opal-cedar), written by
[Gabriel Manor](https://github.com/gemanor) for the blog post. Moving it here:

- pins every image (OPAL 0.9.9, nginx, Alpine, Node 24, Python 3.13) and every dependency, and runs
  the APIs from their own images instead of installing packages at start-up;
- serves the policy from a git server inside the stack that commits `policy/` on every change, where
  the original served the parent folder and needed it to be a clone named `opal-cedar`;
- starts both APIs in the one Compose stack, reaching the agent on the Compose network instead of
  `host.docker.internal`;
- fixes the Python API, which answered 415 to a `GET` without a JSON body, and ran Flask's debugger
  on all interfaces;
- writes the user into the Cedar UID as a JSON string, so a quote in the `user` header can't change
  the principal;
- adds the `user` role entity, removes a duplicate entity and a duplicate data source, and includes
  the writers' karma in `data/data.json`;
- adds the page, the tests and CI.

## License

Apache-2.0, as the original repository; see [LICENSE](LICENSE).
