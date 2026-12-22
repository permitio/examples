# Secure a Langflow app with Permit.io: the tutorial's flight booking app

The runnable app behind the docs tutorial
[Secure a Langflow app with Permit.io](https://docs.permit.io/ai-security/integrations/langflow):
a flight booking assistant in [Langflow](https://www.langflow.org) whose three flows ask
[Permit.io](https://www.permit.io) before they search flights, answer policy questions or book a
ticket. It uses the Permit components from the
[`permit-langflow`](https://pypi.org/project/permit-langflow/) package (source:
[permitio/integrations](https://github.com/permitio/integrations/tree/main/permit-langflow)), and runs with
Docker Compose.

[![The Flight Search flow in Langflow: Text Input feeds JWT Validator, whose User ID goes to Permissions Check set to search on flight; its Allowed and Denied outputs drive an If-Else that routes to two Chat Outputs](screenshots/canvas-search.png)](screenshots/canvas-search.png)

For a different use of the same components, a retrieval-augmented generation (RAG) chat whose
answers only use the records the user may read, see [ai-langflow-rag-demo](../ai-langflow-rag-demo).

The three flows apply the tutorial's perimeters of the
[Four-Perimeter Framework](https://docs.permit.io/ai-security/framework):

| Flow               | What it enforces                                                                              | Perimeter                                    |
| ------------------ | --------------------------------------------------------------------------------------------- | -------------------------------------------- |
| Flight Search      | Only users allowed to `search` on `flight` reach the search                                   | Prompt filtering                             |
| Flight Information | Only users allowed to `info` on `flight` get policy answers                                   | Secure external access                       |
| Flight Booking     | Only users allowed to `create` on `booking` book; only the bookings they may create come back | Secure external access, response enforcement |

## How it works

1. `setup` writes the tutorial's policy to your Permit environment: the `flight` and `booking`
   resources, three user attributes, three ABAC user sets with the actions each is granted, and
   the two test users with their attributes. Then it waits until the PDP answers as the policy
   says, and exits.
2. `jwks` signs one RS256 test JWT for each test user, prints them, and serves the public key as a
   JSON Web Key Set (JWKS).
3. Langflow starts with the `permit-langflow` components and the three flows loaded.
4. You paste a token into a flow and send a message. **JWT Validator** verifies the token against
   the JWKS and outputs its `sub` claim as the user key. **Permissions Check** asks the local PDP
   whether that user may do the flow's action on its resource. An **If-Else** sends the message
   down the allowed path, or sends the denial to the chat.
5. In Flight Booking, **Data Protection** also asks the PDP which of the bookings the user may
   `create`, and the answer lists only those.

## What's in it

| Path                     | What it holds                                                                                |
| ------------------------ | -------------------------------------------------------------------------------------------- |
| `flows/`                 | The three flows as Langflow JSON, which Langflow imports at start                            |
| `example/flows.py`       | Builds the flows from the components and writes `flows/` (a test fails when they drift apart) |
| `example/policy.py`      | The tutorial's policy and test users, as data                                                |
| `example/setup.py`       | Writes them to your Permit environment; safe to run again                                    |
| `example/make_test_jwt.py` | The tutorial's `make_test_jwt.py`: writes `jwks.json` and prints a token per test user     |
| `Dockerfile`             | One image for `langflow`, `setup` and `jwks`                                                 |
| `docker-compose.yml`     | The PDP, `setup`, `jwks` and Langflow                                                        |
| `e2e/`                   | The browser test and the mock PDP it runs against                                            |

The components are not copied here: the image installs `permit-langflow==0.2.2` from PyPI, and
Langflow loads them from the folder `python -m permit_langflow` prints
(`LANGFLOW_COMPONENTS_PATH`). Langflow lists them under **Permit**.

Where the tutorial suggests an agent, a vector store or an API Request on the allowed path, the
flows here put a Prompt Template, so they run with no model and no other account. The Permit
components and their wiring are the tutorial's. To build a full assistant, connect those components
to the **True** output of If-Else, not to **Case True** (see
[How the flows are wired](#how-the-flows-are-wired)), and set `OPENAI_API_KEY` in `.env`.

## The policy

`example/policy.py` holds it; this is what `example/setup.py` writes.

**Resources**

| Resource  | Actions                                           | Attributes                      |
| --------- | ------------------------------------------------- | ------------------------------- |
| `flight`  | `search`, `info`, `viewprice`, `viewavailability` | `type`, `sensitivity` (strings) |
| `booking` | `create`, `modify`, `cancel`, `view`              | `type`, `sensitivity` (strings) |

**User attributes**: `verified` (bool), `membership_tier` (array) and `region` (string).

**ABAC user sets** and the actions each is granted:

| User set                 | Condition                                       | Granted                                                                              |
| ------------------------ | ----------------------------------------------- | ------------------------------------------------------------------------------------ |
| `membership_tier_access` | `user.verified` equals `true`                   | `booking:create`, `modify`, `cancel`, `view`; `flight:viewavailability`, `viewprice` |
| `regional_restrictions`  | `user.region` equals `domestic`                 | `booking:create`; `flight:search`, `info`                                            |
| `sensitive_data_access`  | `user.membership_tier` array contains `premium` | `booking:create`, `modify`; `flight:viewprice`                                       |

`membership_tier` is an array, so `sensitive_data_access` uses `array_contains`: `equals` would
compare the whole array with the string `premium` and never match.

**Test users** (no roles: the user sets decide everything):

| User       | Attributes                                                               | In user sets                                                               |
| ---------- | ------------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| `user-001` | `membership_tier: ["premium"]`, `region: domestic`, `verified: true`     | `membership_tier_access`, `regional_restrictions`, `sensitive_data_access` |
| `user-002` | `membership_tier: ["basic"]`, `region: international`, `verified: false` | none, so the PDP denies every check                                        |

The policy uses ABAC user sets, which the Cloud PDP does not evaluate, so the stack runs a local
PDP (`permitio/pdp-v2`).

## Run it with Docker Compose

You need Docker and a Permit environment API key (in Permit: **Settings > API Keys**). Setup writes
the policy into that environment, so use one made for this example.

```
cp .env.example .env          # then set PERMIT_API_KEY
docker compose up --build
```

Compose starts the PDP, runs `setup` once, starts the JWKS server, then starts Langflow on
http://localhost:7860 (it signs you in automatically, so it listens on localhost only).
`docker compose logs setup` shows each object setup created or updated.

1. Get the test tokens:

   ```
   docker compose logs jwks
   ```

   ```text
   user-001: eyJhbGciOiJSUzI1NiIsImtpZCI6ImZsaWdodC1kZW1vLWtleSIsInR5cCI6IkpXVCJ9...
   user-002: eyJhbGciOiJSUzI1NiIsImtpZCI6ImZsaWdodC1kZW1vLWtleSIsInR5cCI6IkpXVCJ9...
   ```

   The JWKS is at http://localhost:8080/jwks.json (`http://jwks:8080/jwks.json` inside Compose).

2. Open Langflow, then a flow (**Flight Search**, **Flight Information** or **Flight Booking**).
3. Paste a token into the **Text Input** node on the canvas.
4. Open the **Playground** and send a message:

   | Flow               | Message                                |
   | ------------------ | -------------------------------------- |
   | Flight Search      | "Flights from NYC to LA"               |
   | Flight Information | "What's the pet travel policy?"        |
   | Flight Booking     | "Book a ticket for me from LAX to BOS" |

### Expected results

| Flow               | `user-001` (premium, domestic, verified)                                                        | `user-002` (basic, international, unverified)         |
| ------------------ | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Flight Search      | Allowed: `Searching flights for: ...` (`regional_restrictions` grants `flight:search`)          | `Permission denied for user-002 to search on flight`  |
| Flight Information | Allowed: `Looking up the flight policy for: ...` (`regional_restrictions` grants `flight:info`) | `Permission denied for user-002 to info on flight`    |
| Flight Booking     | Allowed, with `Bookings you may create: booking-1001,booking-1002,booking-1003`                 | `Permission denied for user-002 to create on booking` |

A token that does not verify (expired, another key, not a JWT) stops the flow at JWT Validator
with the reason, before any PDP call.

### Run a flow through the API

Create an API key in Langflow (**Settings > Langflow API Keys**), then:

```
curl -s http://localhost:7860/api/v1/run/6f1b3f1e-1a6e-4d0b-9a51-5d0f6c7a0001 \
  -H "x-api-key: $LANGFLOW_API_KEY" -H 'Content-Type: application/json' \
  -d '{"input_value": "Flights from NYC to LA", "input_type": "chat", "output_type": "chat",
       "tweaks": {"jwt_input": {"input_value": "<token>"}}}'
```

The flow IDs end in `0001` (Flight Search), `0002` (Flight Information) and `0003` (Flight
Booking). `tweaks.jwt_input` sets the token on the Text Input node.

Each decision shows up in Permit's [audit logs](https://docs.permit.io/how-to/use-audit-logs/types-and-filtering).

Stop it with `docker compose down`; add `-v` to also delete Langflow's database and the JWT key.

## How the flows are wired

Each flow starts with a **Text Input** (the JWT) and a **Chat Input** (the message):

1. **Text Input** goes to **JWT Token** of **JWT Validator**.
2. The **User ID** output of JWT Validator goes to **User ID** of **Permissions Check** (and of
   **Data Protection** in Flight Booking).
3. The **Allowed** output of Permissions Check goes to **Text Input** of **If-Else**, with
   **Operator** `contains` and **Match Text** `Permission granted`.
4. The allowed path (here a Prompt Template that takes the Chat Input) goes to **Case True** of
   If-Else, and the **Denied** output of Permissions Check goes to **Case False**. Both are
   advanced fields of If-Else: in a new If-Else, show them with **Controls** before you connect
   them (the shipped flows have them shown). Without Case True, If-Else passes on its Text Input
   (the `Permission granted ...` sentence) instead of the message. Without Denied, If-Else doesn't
   run for a denied user, and the chat gets no answer.
5. The **True** and **False** outputs of If-Else go to two **Chat Output** nodes. If-Else stops the
   branch it does not take, so only one of them runs.

**Case True** is an input: what feeds it runs before If-Else decides, for a denied user too. Here
that is a Prompt Template, which only writes text. Connect a component that must run only for
allowed users, such as an agent, a vector store or an API Request, to the **True** output.

Permissions Check stops what is connected only to the output it doesn't use, so a component
connected to **Allowed** alone doesn't run for a denied user. That is new in permit-langflow 0.2.2.
A flow you saved with an earlier version keeps that version's code: open it in Langflow and click
**Update** on its Permit components.

Permissions Check emits text, not a boolean: an If-Else that compares with `equals` `True` never
matches. The inputs and outputs of each component are in the
[permit-langflow README](https://github.com/permitio/integrations/tree/main/permit-langflow#the-components).

## Run it in dev mode

Langflow on your machine, the PDP and the JWKS server in Docker: the setup the docs tutorial
describes. Needs [uv](https://docs.astral.sh/uv/).

```
cp .env.example .env                  # set PERMIT_API_KEY
uv sync
docker compose up -d pdp jwks
set -a; . ./.env; set +a
uv run python -m example.setup
uv run python -m example.flows --dev  # the flows with the tutorial's URLs, in .flows-dev/
docker compose logs jwks              # the test tokens
LANGFLOW_COMPONENTS_PATH="$(uv run python -m permit_langflow)" \
  LANGFLOW_LOAD_FLOWS_PATH=.flows-dev \
  LANGFLOW_VARIABLES_TO_GET_FROM_ENVIRONMENT=PERMIT_API_KEY uv run langflow run
```

The flows in `flows/` point at the Compose hostnames (`http://pdp:7000`,
`http://jwks:8080/jwks.json`); the ones `--dev` writes point at the ports Compose publishes
(`http://localhost:7766`, `http://localhost:8080/jwks.json`), the values the tutorial uses.

## Checks

```
uv run ruff format --check .
uv run ruff check .
uv run ty check
uv run pytest
```

The tests run the three flows with lfx, from the code and from `flows/*.json`, for the allowed
user, the denied user and an invalid token, against a real JWKS server and real RS256 tokens with
the Permit SDK mocked. They also check that `flows/` matches `example/flows.py`, the setup's writes
and retries, the test JWTs, and the mock PDP. The components' own tests live in
[permitio/integrations](https://github.com/permitio/integrations/tree/main/permit-langflow).

The CI audit (`pip-audit`) ignores four orjson advisories (PYSEC-2026-4403 to 4406): no orjson
release fixes them yet, and Langflow imports orjson directly.

`pyproject.toml` keeps uv to releases that are a week old, except for `permit-langflow`, Permit's
own package, whose 0.2.2 this example is written for.

## Browser test

`e2e/` holds a browser test (pytest-playwright, Chromium) that CI runs on every PR. It opens the
flows list, the Permit components in the sidebar, each flow's canvas, and each flow's Playground
with the `user-001` and `user-002` tokens, and checks the allowed or denied answer, with no console
errors or failed requests. It needs no Permit account: `docker-compose.e2e.yml` replaces the PDP
with `e2e/mock_pdp.py`, which answers from `e2e/pdp_decisions.json` (a test checks that file
against `example/policy.py`), and turns setup into a no-op.

```
export PERMIT_API_KEY=e2e COMPOSE_FILE=docker-compose.yml:docker-compose.e2e.yml
docker compose up -d --build --wait
uv run playwright install chromium
uv run pytest e2e
docker compose down -v
```

CI then restarts the mock PDP with `MOCK_PDP_ALLOW_ALL=true` and checks that the `user-002` tests
fail, so the test cannot pass with no access control. Without `COMPOSE_FILE` (and with your real
key), the same test runs against the real PDP. Add `--headed` to watch it.

## Screenshots

Taken at 1440×900 (2× scale) from this example in dev mode, against a local Permit backend and
`permitio/pdp-v2` 0.9.16, after `example/setup.py` ran.

### The policy in Permit

What `example/setup.py` writes. In the console: **Policy** and **Directory**.

| Policy Editor: the actions each user set is granted                                   | ABAC Rules: the three user sets                                                  |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| [![Policy Editor grid](screenshots/console-policy-editor.png)](screenshots/console-policy-editor.png) | [![ABAC user sets](screenshots/console-user-sets.png)](screenshots/console-user-sets.png) |

| The `flight` resource                                                                 | The `booking` resource                                                             |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| [![flight resource](screenshots/console-resource-flight.png)](screenshots/console-resource-flight.png) | [![booking resource](screenshots/console-resource-booking.png)](screenshots/console-resource-booking.png) |

| `regional_restrictions`: `user.region` equals `domestic`                              | `membership_tier_access`: `user.verified` equals `true`                            |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| [![regional_restrictions](screenshots/console-user-set-regional_restrictions.png)](screenshots/console-user-set-regional_restrictions.png) | [![membership_tier_access](screenshots/console-user-set-membership_tier_access.png)](screenshots/console-user-set-membership_tier_access.png) |

| `sensitive_data_access`: `user.membership_tier` contains `premium`                    | User attributes                                                                    |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| [![sensitive_data_access](screenshots/console-user-set-sensitive_data_access.png)](screenshots/console-user-set-sensitive_data_access.png) | [![User attributes](screenshots/console-user-attributes.png)](screenshots/console-user-attributes.png) |

| The test users (no roles)                                                             | `user-001`'s attributes                                                            | `user-002`'s attributes                                                            |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| [![Users](screenshots/console-users.png)](screenshots/console-users.png) | [![user-001 attributes](screenshots/console-user-001-attributes.png)](screenshots/console-user-001-attributes.png) | [![user-002 attributes](screenshots/console-user-002-attributes.png)](screenshots/console-user-002-attributes.png) |

### The flows in Langflow

[![The three flows in Langflow's flows list](screenshots/flows-list.png)](screenshots/flows-list.png)

| Flight Information                                                                    | Flight Booking (with Data Protection)                                              |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| [![Flight Information canvas](screenshots/canvas-information.png)](screenshots/canvas-information.png) | [![Flight Booking canvas](screenshots/canvas-booking.png)](screenshots/canvas-booking.png) |

The canvases show the dev-mode URLs (`http://localhost:7766`, `http://localhost:8080/jwks.json`);
the flows in `flows/` use the Compose hostnames.

### Runs

| Flow               | `user-001`: allowed                                                                 | `user-002`: denied                                                                |
| ------------------ | ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Flight Search      | [![Search allowed](screenshots/search-premium-allowed.png)](screenshots/search-premium-allowed.png) | [![Search denied](screenshots/search-basic-denied.png)](screenshots/search-basic-denied.png) |
| Flight Information | [![Information allowed](screenshots/information-premium-allowed.png)](screenshots/information-premium-allowed.png) | [![Information denied](screenshots/information-basic-denied.png)](screenshots/information-basic-denied.png) |
| Flight Booking     | [![Booking allowed](screenshots/booking-premium-allowed.png)](screenshots/booking-premium-allowed.png) | [![Booking denied](screenshots/booking-basic-denied.png)](screenshots/booking-basic-denied.png) |

A token that is not a JWT stops Flight Search at JWT Validator, before any PDP call:

[![JWT validation failed](screenshots/search-invalid-token.png)](screenshots/search-invalid-token.png)

## License

MIT. See [LICENSE](LICENSE).
