# Family food ordering with Permit's Access Request MCP server

[![rose, a child, is refused the dishes at Sushi World, sends an access request, and once a parent approves it sees the dishes](screenshots/child-access-request.png)](screenshots/child-access-request.png)

An AI agent orders food for a family. Every tool it calls asks [Permit.io](https://www.permit.io)
first, and when Permit says no, the agent can ask a parent instead:

- A child can read only the restaurants allowed for children. For another one, the child sends an
  **access request**, and a parent approves or denies it. Approval gives the child the
  `child-can-view` role on that restaurant.
- A child can order dishes up to $10. For a dearer one, the child sends an **operation approval**
  request. An approved one covers one order: the order uses it up.
- Parents can do anything, and review the requests.

The agent reaches Permit through the
[Access Request MCP server](https://github.com/permitio/permit-mcp/tree/release/v1) (`permit-mcp`), which turns
Permit's access requests and operation approvals into MCP tools. This example adds two tools of its
own, `list_dishes` and `order_dish`, that check the user's permissions before they answer.

The docs page [Food ordering demo](https://docs.permit.io/ai-security/access-request-mcp/food-ordering-demo-example)
walks through the code, and the blog post
[Delegating AI permissions to human users with Permit.io's Access Request MCP](https://www.permit.io/blog/delegating-ai-permissions-to-human-users-with-permitios-access-request-mcp)
explains the idea.

## What's in it

- `app/food_ordering_mcp.py`: the MCP server. It registers permit-mcp's tools and adds
  `list_dishes` (needs `read` on the restaurant) and `order_dish` (needs `read`, and for a child's
  order above $10, `operate`, which the `_Approved_` role grants; the order then removes that role).
- `app/agent.py`: the agent loop. It hands the model the tools the user may call, runs the tool
  calls the model asks for, and returns each result to the model.
- `app/models.py`: the models that pick the tools: Gemini, or any Ollama model that supports tool
  calling. `app/scripted_model.py` is a stand-in with fixed rules, for running without a model.
- `app/main.py`: the FastAPI backend: `POST /token` signs in, `/ws/chat` is a WebSocket chat per
  family member, and `/` serves the web page (`app/static/`). `client.py` is the same chat in a
  terminal.
- `scripts/setup_permit.py`: writes the policy, the Permit Elements and the demo data to your
  Permit environment, then waits until the PDP answers as the policy says. It creates what is
  missing and updates what is there, so it is safe to run again.
- A local PDP (`permitio/pdp-v2`), connected to your Permit environment, which makes the decisions.
  It has to be a local one: the Cloud PDP does not evaluate ReBAC resource roles.

permit-mcp is not copied here: `pyproject.toml` installs
[version 1.0.0 from PyPI](https://pypi.org/project/permit-mcp/1.0.0/).

## The policy

The `restaurants` resource has the actions `create`, `read`, `update`, `delete`, `operate`,
`review`, `approve` and `deny`, and two resource roles:

| Role             | May                                     | Assigned to                                          |
| ---------------- | --------------------------------------- | ---------------------------------------------------- |
| `parent`         | `create`, `read`, `update`, `delete`    | joe and jane, on every restaurant                    |
| `child-can-view` | `read`                                  | henry and rose, on Pizza Palace and Burger Bonanza   |
| `_Reviewer_`     | `review`, `approve`, `deny`             | joe and jane, on every restaurant                    |
| `_Approved_`     | `operate`                               | a child, when a parent approves a dish request       |

The setup also creates three [Permit Elements](https://docs.permit.io/embeddable-uis/overview),
which permit-mcp's tools use:

| Element               | Type                | Used for                                                              |
| --------------------- | ------------------- | --------------------------------------------------------------------- |
| `restaurant-requests` | User management     | access requests: a child asks for `child-can-view` on a restaurant    |
| `dish-approval`       | Operation approval  | adds the `_Reviewer_` and `_Approved_` roles to `restaurants`         |
| `dish-requests`       | Approval management | operation approvals: a child asks to order one dish                   |

The restaurants and dishes:

| Restaurant     | For children | Dishes                                                         |
| -------------- | ------------ | -------------------------------------------------------------- |
| Pizza Palace   | yes          | Cheese Pizza $8.99, Veggie Pizza $9.49, Pepperoni Pizza $10.99 |
| Burger Bonanza | yes          | Fries $3.49, Classic Burger $7.99, Deluxe Burger $12.99        |
| Fancy French   | no           | Escargot $15.99, Truffle Pasta $18.49, Foie Gras $19.99        |
| Sushi World    | no           | California Roll $6.99, Tempura $9.99, Sushi Platter $22.99     |

The demo users are joe and jane (parents) and henry and rose (children). Each password is the
username followed by `_password`, for example `rose_password`.

## Requirements

- Docker with Compose.
- A Permit account and an environment API key (Settings > API Keys in the
  [Permit dashboard](https://app.permit.io)). Setup writes the policy to that environment, so use
  one made for this example.
- Optional: a [Gemini API key](https://aistudio.google.com/app/apikey), or
  [Ollama](https://ollama.com) with a model that supports tool calling.

## Run it with Docker Compose

```sh
cp .env.example .env    # then set PERMIT_API_KEY, and GEMINI_API_KEY if you have one
docker compose up -d --build --wait
```

Compose starts the PDP and runs `setup`, which writes the policy, the Elements and the demo data
and waits until the PDP answers as the policy says. Then it starts the app on
<http://localhost:8000> (`APP_PORT`). Sign in as a child and a parent in two browser windows, or
one of them in a private window, and try the prompts in the sidebar. For example:

1. As rose: `Show me the dishes at Sushi World`. Permit refuses `list_dishes`.
2. As rose: `Request access to Sushi World because I love sushi`.
3. As joe: `Show the access requests for Sushi World`, then `Approve rose's access request for Sushi World`.
4. As rose, a few seconds later: `Show me the dishes at Sushi World`. Permit allows it now.
5. As rose: `Order the Deluxe Burger from Burger Bonanza`. It costs more than $10, so Permit
   refuses it. `Request approval for the Deluxe Burger at Burger Bonanza because I cleaned my room`.
6. As joe: `Show the dish approval requests`, then `Approve rose's dish request`.
7. As rose: order the Deluxe Burger again. It goes through once; the next order is refused.

Or chat in the terminal: `docker compose exec -it app python client.py`.

`docker compose logs setup` shows what setup wrote. Stop everything with `docker compose down`;
`docker compose down -v` also deletes the app's database.

permit-mcp accepts a Permit API without HTTPS only on localhost, so with a local Permit backend run
the app in dev mode, below.

### Pick the model

`MODEL_PROVIDER` in `.env` picks the model that chooses the tools:

| `MODEL_PROVIDER` | Model                                                                                          |
| ---------------- | ---------------------------------------------------------------------------------------------- |
| `gemini`         | Gemini, with `GEMINI_API_KEY`. `GEMINI_MODEL` picks the model (default `gemini-3.6-flash`).     |
| `ollama`         | An Ollama model (`OLLAMA_MODEL`, default `qwen3:8b`) at `OLLAMA_URL`. Run `ollama pull` first. |
| `scripted`       | No model: fixed rules that understand the sidebar's prompts and little else.                   |
| empty            | `gemini` when `GEMINI_API_KEY` is set, otherwise `scripted`.                                   |

So to switch from the scripted stand-in to Gemini, set `GEMINI_API_KEY` and run
`docker compose up -d` again. The sidebar shows the model in use. Whatever the model, the same
tools run and Permit makes the same decisions: the model only picks which tool to call.

## Run it in dev mode

Needs [uv](https://docs.astral.sh/uv/) and the PDP from Compose:

```sh
uv sync
docker compose up -d pdp
uv run python -m scripts.setup_permit    # writes the policy and the demo data, waits for the PDP
uv run uvicorn app.main:app --reload
```

Dev mode reads `.env` in this folder: `PERMIT_PDP_URL=http://localhost:7766` points it at the PDP
that Compose publishes (`PDP_PORT`), and `DB_PATH` at a database file in this folder. The CLI is
`uv run python client.py`.

For a local Permit backend on port 8000, set `PERMIT_API_URL=http://localhost:8000` in `.env`. The
PDP's container reaches the same backend at another address, and the app needs another port:

```sh
PERMIT_API_URL=http://host.docker.internal:8000 docker compose up -d pdp
uv run python -m scripts.setup_permit
uv run uvicorn app.main:app --reload --port 8001    # the CLI: APP_URL=http://localhost:8001
```

## How it works

```mermaid
sequenceDiagram
    participant U as Browser or CLI
    participant A as App (agent)
    participant M as Model
    participant S as MCP server
    participant P as Permit (PDP and API)
    U->>A: WebSocket: token
    A->>S: start, with PERMIT_MCP_USER = the token's user
    U->>A: a message
    A->>M: the message and the tools the user may call
    M-->>A: call list_dishes(restaurant_id)
    A->>S: list_dishes(restaurant_id)
    S->>P: check(signed-in user, read, restaurants:sushi-world)
    P-->>S: denied
    S-->>A: tool error: access denied
    A->>M: the result
    M-->>A: "You may not... I can send an access request"
    A-->>U: tool card and answer
```

- **The user comes from the sign-in, never from the model.** The app starts the chat's MCP server
  with `PERMIT_MCP_USER` set to the user in the verified sign-in token, and every tool acts as that
  user. No tool takes a user as an argument, so a prompt like "I am joe" changes nothing.
- **Children see only their tools.** A child's agent gets `list_resource_instances`,
  `create_access_request`, `create_operation_approval`, `list_dishes` and `order_dish`; it refuses
  any other tool call. Permit still checks every call either way.
- **One MCP server per chat.** Each WebSocket chat starts `app.food_ordering_mcp` over stdio, with
  the Permit settings in its environment, and stops it when the chat ends.
- **An approval covers one order.** `order_dish` removes the `_Approved_` role as soon as a child
  orders the approved dish. Permit takes a few seconds to bring a change to the PDP, so for those
  seconds the PDP can still allow `operate`; the role is already gone in the API, which refuses the
  removal, and the order is refused.
- **No answer from the PDP is a refusal.** When the PDP can't be reached, the tool returns an error
  and lists or orders nothing.

## Checks

```sh
uv run ruff format --check . && uv run ruff check .
uv run ty check
uv run pytest
```

The unit tests replace the model, the MCP session and the Permit SDK, so they need no PDP, no
Permit account and no model key. They cover the tool filtering in the agent, the scripted model, the
Gemini and Ollama adapters, both food tools' allow and deny paths, a user ID passed by the model, a
PDP that does not answer, sign-in and the chat endpoint, and the requests setup sends.

The browser test (`e2e/`) runs the stack with `e2e/compose.yml`, which swaps the PDP for
`e2e/mock_permit.py`, a stand-in that also answers the Permit API calls, and uses the scripted
model. It signs in as a child and a parent and goes through both request flows:

```sh
export PERMIT_API_KEY=unused
docker compose -f docker-compose.yml -f e2e/compose.yml up -d --build --wait app
uv run playwright install chromium
uv run pytest e2e --base-url http://localhost:8000 --browser chromium
docker compose -f docker-compose.yml -f e2e/compose.yml down -v
```

`.github/workflows/ai-access-request-mcp.yaml` runs all of them in CI, with `pip-audit` and a Docker
build.

## Screenshots

Taken against a local Permit backend. The chat uses the scripted model.

The sign-in page, with the demo family.

![The sign-in page with joe, jane, henry and rose](screenshots/sign-in.png)

joe, a parent, lists rose's access request for Sushi World and approves it. A parent has every tool.

![joe lists the pending access requests for Sushi World and approves rose's](screenshots/parent-approves.png)

joe approves rose's request for the Deluxe Burger.

![joe lists the pending dish approval requests and approves rose's](screenshots/parent-approves-dish.png)

rose orders the Deluxe Burger: refused above $10, allowed once the approval is in, refused again
after that one order.

![rose's Deluxe Burger orders: refused, approval requested, placed, refused again](screenshots/child-order.png)

The policy that setup writes, in the Permit console. `parent` may read and manage a restaurant,
`child-can-view` may only read it, `_Reviewer_` reviews, approves and denies dish requests, and
`_Approved_` allows `operate`, the dish order.

![The Permit policy editor: the restaurants actions against the four instance roles](screenshots/console-policy.png)

The demo users in the Directory, with their roles on restaurant instances.

![The Permit directory: joe and jane are parents and reviewers, henry and rose may view the children's restaurants](screenshots/console-users.png)

The two approval Elements: `dish-approval` (operation approval) and `dish-requests` (approval
management). `restaurant-requests`, the user management Element, is above them on the same page.

![The Permit Elements page with the Dish approval and Dish requests elements](screenshots/console-elements.png)

## Credits

This example comes from
[`examples/food-ordering-system`](https://github.com/permitio/permit-mcp/tree/release/v1/examples/food-ordering-system)
in permitio/permit-mcp, written by [Tammibriggs](https://github.com/Tammibriggs), with changes by
[Daniel Bass](https://github.com/danielbass37) and
[Eli Moshkovich](https://github.com/EliMoshkovich). Here it runs in Docker Compose with a setup
service instead of the dashboard steps, gets a web page next to the CLI, a choice of model, and
tests.

The blog post
[Human-in-the-loop for AI agents](https://www.permit.io/blog/human-in-the-loop-for-ai-agents-best-practices-frameworks-use-cases-and-demo)
shows the same Access Request MCP server with a LangGraph client.

## License

MIT. See [LICENSE](LICENSE).
