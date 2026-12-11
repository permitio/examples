# Secure a Langflow app with Permit.io

Three [Langflow](https://www.langflow.org) components that ask [Permit.io](https://www.permit.io)
before a flow goes on, and the flight booking assistant from the tutorial
[Secure a Langflow app with Permit.io](https://docs.permit.io/ai-security/integrations/langflow),
ready to run with Docker Compose:

[![The Flight Search flow in Langflow: Text Input and Chat Input feed JWT Validator, whose User ID goes to Permissions Check; its Allowed and Denied outputs drive an If-Else that routes to two Chat Outputs](screenshots/canvas-search.png)](screenshots/canvas-search.png)

| Component         | What it does                                                                              | Permit call                                               |
| ----------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| JWT Validator     | Verifies an RS256 JWT against a JWKS endpoint and outputs its `sub` claim as the user key | none                                                      |
| Permissions Check | Asks the PDP whether the user may do an action on a resource; Allowed and Denied outputs  | `permit.check()`                                          |
| Data Protection   | Keeps the resource IDs the user may do an action on                                       | `permit.bulk_check()`, or `permit.get_user_permissions()` |

The three flows apply the tutorial's perimeters of the
[Four-Perimeter Framework](https://docs.permit.io/ai-security/framework):

| Flow               | What it enforces                                                                              | Perimeter                                    |
| ------------------ | --------------------------------------------------------------------------------------------- | -------------------------------------------- |
| Flight Search      | Only users allowed to `search` on `flight` reach the search                                   | Prompt filtering                             |
| Flight Information | Only users allowed to `info` on `flight` get policy answers                                   | Secure external access                       |
| Flight Booking     | Only users allowed to `create` on `booking` book; only the bookings they may create come back | Secure external access, response enforcement |

Here a setup service writes the tutorial's policy and test users, a JWKS service signs the test
JWTs, and Langflow starts with the components and the flows loaded.

## What's in it

- `components/permit/`: the three components, one file each. Langflow loads them from
  `LANGFLOW_COMPONENTS_PATH` and lists them under **permit**. Each file is self-contained, so you
  can copy the folder into your own Langflow (see
  [Use the components in your own Langflow](#use-the-components-in-your-own-langflow)).
- `flows/`: the three flows as Langflow JSON, which Langflow imports at start. They are generated
  from `example/flows.py` (`uv run python -m example.flows`); a test fails when they drift apart.
- `example/policy.py`: the tutorial's policy and test users, as data.
- `example/setup.py`: writes them to your Permit environment, then waits until the PDP answers as
  the policy says. It creates what is missing and updates what is there, so it is safe to run
  again.
- `example/make_test_jwt.py`: the tutorial's `make_test_jwt.py`. It writes `jwks.json` and prints
  one RS256 token for `user-001` and one for `user-002`. It keeps the private key in a file of its
  own, so the tokens stay valid when the JWKS server restarts.
- A local PDP (`permitio/pdp-v2`), connected to your Permit environment, which makes the decisions.
  The policy uses attribute-based (ABAC) user sets, which the Cloud PDP does not evaluate.

Where the tutorial puts an Astra Assistant Agent, Astra DB, URL or API Request component on the
allowed path, the flows here put a Prompt Template, so they run with no model and no other
account. The Permit components and their wiring are the tutorial's. To build the full flows, add
those components on the If-Else **True** path and set `OPENAI_API_KEY` in `.env`.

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

## Run it with Docker Compose

You need Docker and a Permit environment API key (in Permit: **Settings > API Keys**). Setup writes
the policy into that environment, so use one made for this example.

```
cp .env.example .env          # then set PERMIT_API_KEY
docker compose up --build
```

Compose starts the PDP, runs `setup` once, starts the JWKS server, then starts Langflow on
http://localhost:7860 (it signs you in automatically, so it listens on localhost only).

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
   (the `Permission granted ...` sentence) instead of the message; without Case False, the denied
   path gets an empty message.
5. The **True** and **False** outputs of If-Else go to two **Chat Output** nodes. If-Else stops the
   branch it does not take, so only one of them runs.

Permissions Check emits text, not a boolean: an If-Else that compares with `equals` `True` never
matches.

## The components

All three read the Permit API key from the Langflow global variable `PERMIT_API_KEY` by default
(Compose creates it from your `.env`). **PDP URL** defaults to `PERMIT_PDP_URL`, **JWKS URL** to
`PERMIT_JWKS_URL` (Compose sets both to the services in the stack).

### JWT Validator

| Input     | Display name | Description                                                                |
| --------- | ------------ | -------------------------------------------------------------------------- |
| jwt_token | JWT Token    | The JWT to verify. RS256 only; it needs a `kid` header and a `sub` claim.  |
| jwks_url  | JWKS URL     | The JWKS endpoint, for example `https://<your-idp>/.well-known/jwks.json`. |

Output **User ID** (`user_id`): the token's `sub` claim. It verifies the signature with the key
whose `kid` the token names, and the expiry when the token has one. A token that fails raises an
error that names the reason, and the flow stops.

### Permissions Check

| Input    | Display name | Description                                                  |
| -------- | ------------ | ------------------------------------------------------------ |
| user_key | User ID      | The user key, usually from JWT Validator.                    |
| action   | Action       | The action, for example `search`.                            |
| resource | Resource     | A resource type (`flight`) or an instance (`flight:fl-100`). |
| tenant   | Tenant       | Optional tenant key. Empty: the default tenant.              |
| pdp_url  | PDP URL      | The PDP's URL.                                               |
| api_key  | API Key      | The environment API key the PDP is connected to.             |

Outputs **Allowed** (`Permission granted for <user> to <action> on <resource>`, empty when denied)
and **Denied** (`Permission denied for <user> to <action> on <resource>`, empty when allowed).
Both read one `permit.check()` per run. A PDP that cannot be reached raises an error instead of
answering as a denial.

### Data Protection

| Input         | Display name  | Description                                        |
| ------------- | ------------- | -------------------------------------------------- |
| user_key      | User ID       | The user key, usually from JWT Validator.          |
| action        | Action        | The action, for example `create`.                  |
| resource_type | Resource Type | The resource type, for example `booking`.          |
| filter_ids    | Filter IDs    | Resource keys to check, a list or comma-separated. |
| pdp_url       | PDP URL       | The PDP's URL.                                     |
| api_key       | API Key       | The environment API key the PDP is connected to.   |

Output **Allowed IDs** (`allowed_ids`): the keys the user may do the action on, comma-separated.
With Filter IDs it checks those keys in one `permit.bulk_check()`, which evaluates every kind of
rule. Without, it lists the instances from `permit.get_user_permissions()`, which only covers what
the user's roles reach (RBAC and ReBAC): an ABAC policy like this one needs Filter IDs. In Flight
Booking, Filter IDs stands in for the IDs the tutorial's booking API returns.

## Use the components in your own Langflow

Install the Permit SDK and PyJWT into Langflow's environment, copy `components/permit/` into a
folder on `LANGFLOW_COMPONENTS_PATH`, and restart Langflow:

```
uv pip install permit==3.0.1 'pyjwt[crypto]==2.15.1'
LANGFLOW_COMPONENTS_PATH=/path/to/components langflow run
```

To fill the API Key fields from the environment, set `PERMIT_API_KEY` and
`LANGFLOW_VARIABLES_TO_GET_FROM_ENVIRONMENT=PERMIT_API_KEY`. Point **PDP URL** at a local PDP for
ABAC rules:

```
docker run -p 127.0.0.1:7766:7000 --env PDP_API_KEY=<your key> permitio/pdp-v2:0.9.16
```

## Dev mode

Langflow on your machine, the PDP in Docker. Needs [uv](https://docs.astral.sh/uv/).

```
cp .env.example .env                  # set PERMIT_API_KEY
uv sync
docker compose up -d pdp
set -a; . ./.env; set +a
uv run python -m example.setup
uv run python -m example.make_test_jwt          # writes .jwks/jwks.json, prints the tokens
python3 -m http.server 8080 --bind 127.0.0.1 --directory .jwks &   # serves only the JWKS
LANGFLOW_COMPONENTS_PATH=components LANGFLOW_LOAD_FLOWS_PATH=flows \
  LANGFLOW_VARIABLES_TO_GET_FROM_ENVIRONMENT=PERMIT_API_KEY uv run langflow run
```

The shipped flows point at the Compose hostnames (`http://pdp:7000`, `http://jwks:8080/jwks.json`).
In dev mode, set **PDP URL** to `http://localhost:7766` and **JWKS URL** to
`http://localhost:8080/jwks.json` on the canvas.

## Checks

```
uv run ruff format --check .
uv run ruff check .
uv run ty check
uv run pytest
```

The tests run each component against a real JWKS server and real RS256 tokens with the Permit SDK
mocked, run the three flows with lfx (from the code and from `flows/*.json`, allowed and denied),
check that `flows/` matches `example/flows.py`, and check the setup's writes and retries.

The CI audit (`pip-audit`) ignores four orjson advisories (PYSEC-2026-4403 to 4406): no orjson
release fixes them yet, and Langflow imports orjson directly.

## Tests

`e2e/` holds a browser test (pytest-playwright, Chromium) that CI runs on every PR. It opens the
flows list, each flow's canvas, and each flow's Playground with the `user-001` and `user-002`
tokens, and checks the allowed or denied answer, with no console errors or failed requests. It
needs no Permit account: `docker-compose.e2e.yml` replaces the PDP with `e2e/mock_pdp.py`, which
answers from `e2e/pdp_decisions.json` (a test checks that file against `example/policy.py`), and
turns setup into a no-op.

```
export PERMIT_API_KEY=e2e COMPOSE_FILE=docker-compose.yml:docker-compose.e2e.yml
docker compose up -d --build --wait
uv run playwright install chromium
uv run pytest e2e
docker compose down -v
```

Without `COMPOSE_FILE` (and with your real key), the same test runs against the real PDP. Add
`--headed` to watch it, or `--tracing retain-on-failure` to keep a trace of each failed test.

## Screenshots

From a run against a local Permit backend with `permitio/pdp-v2:0.9.16`.

The three flows in Langflow:

![The flows list](screenshots/flows-list.png)

The three flows on the canvas (Flight Search is at the top of this page):

![Flight Information on the canvas: Permissions Check asks whether the user may info on flight](screenshots/canvas-information.png)

![Flight Booking on the canvas, with Data Protection filtering booking-1001 to booking-1003](screenshots/canvas-booking.png)

The Playground with the `user-001` token (premium, domestic, verified), allowed:

![Flight Search, user-001 allowed](screenshots/search-premium-allowed.png)

![Flight Information, user-001 allowed](screenshots/information-premium-allowed.png)

![Flight Booking, user-001 allowed, with the bookings Data Protection kept](screenshots/booking-premium-allowed.png)

The same messages with the `user-002` token (basic, international, unverified), denied:

![Flight Search, user-002 denied](screenshots/search-basic-denied.png)

![Flight Information, user-002 denied](screenshots/information-basic-denied.png)

![Flight Booking, user-002 denied](screenshots/booking-basic-denied.png)

A token that is not a JWT stops the flow at JWT Validator:

![Flight Search with an invalid token](screenshots/search-invalid-token.png)
