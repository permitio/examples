# Permit + Hasura: home-brewed authentication in a Python Flask app

A Flask service that does its own sign-up and sign-in through
[Hasura actions](https://hasura.io/docs/2.0/actions/overview/), keeps its users in PostgreSQL
through Hasura, and asks [Permit.io](https://www.permit.io) whether a signed-in user may list the
users' animals. It shows the three points where authentication hands over to authorization:

| Step          | Where                       | What happens with Permit                                              |
| ------------- | --------------------------- | --------------------------------------------------------------------- |
| Sign-up       | `signup_handler` in `app.py` | `permit.api.users.sync(...)` creates the user, with the `member` role |
| Sign-in       | `login_handler` in `app.py`  | none: the JWT carries the email, the user's key in Permit             |
| Permission check | `list_animals` in `app.py` | `permit.check(email, "list", "animals")` before Hasura is queried     |

The policy is two roles on one resource, `animals` with the action `list`:

| Role     | May list animals | Who has it                                        |
| -------- | ---------------- | ------------------------------------------------- |
| `admin`  | yes              | `admin@example.com` (created by setup)            |
| `member` | no               | `member@example.com` (created by setup), and everyone who signs up |

Grant `member` the `list` permission in Permit's policy editor and the same request is allowed a
second later, with no change to the code.

## How it runs

```
client ──signup / login (GraphQL)──▶ Hasura ──action──▶ Flask app ──▶ Hasura (admin secret) ──▶ Postgres
client ──GET /animals (Bearer JWT)──▶ Flask app ──check──▶ Permit PDP
```

| Service  | What it is                                                                                     |
| -------- | ---------------------------------------------------------------------------------------------- |
| `db`     | PostgreSQL: Hasura's metadata and the `user` table (`id`, `email`, `password`, `animal`)       |
| `hasura` | Hasura GraphQL Engine v2. On start it applies `hasura/migrations` and `hasura/metadata`: the `user` table and the `signup` and `login` actions, which anonymous clients may call |
| `pdp`    | Permit's policy decision point, connected to your Permit environment                           |
| `setup`  | Runs `setup_example.py` once: creates the policy and the demo users, waits for the PDP, exits  |
| `app`    | The Flask app (`app.py`) under Gunicorn                                                        |

Passwords are hashed with Argon2. The JWT that `login` returns is signed with `JWT_SECRET` and
carries Hasura's claims, so Hasura accepts it too (as the `user` role).

## Run it with Docker Compose

You need Docker and a Permit account.

1. In [Permit](https://app.permit.io), create a project (or use a new environment) for this
   example and copy its API key from **Settings > API Keys**. Setup writes the policy to that
   environment.
2. Create `.env`:

   ```sh
   cp .env.example .env
   ```

   and set `PERMIT_API_KEY` in it. The local `HASURA_ADMIN_SECRET` and `JWT_SECRET` in the file
   are fine for a local run; replace them for anything else.
3. Start everything:

   ```sh
   docker compose up --build
   ```

   `setup` prints `Setup done.` when the policy and the demo users (`admin@example.com` and
   `member@example.com`, both with the password `permit-demo`) are in place; then the app
   starts on http://localhost:3000. Hasura's console is on http://localhost:8080 (sign in with
   `HASURA_ADMIN_SECRET`).

Ports can be changed in `.env` with `APP_PORT`, `HASURA_PORT` and `PDP_PORT`. To run `setup`
again: `docker compose run --rm setup`. It only creates what is missing and never removes a
permission, so it leaves your changes in the policy editor alone. To stop and delete the data:
`docker compose down -v`.

## Try it

`util.py` is a small client. It signs up and in through Hasura's actions, without the admin
secret, the way a front end would, then calls `/animals`. Run it with
[uv](https://docs.astral.sh/uv/) from this folder:

```sh
# The demo admin may list animals.
uv run python util.py list-animals admin@example.com permit-demo

# The demo member may not: "Failed: 403: Not allowed".
uv run python util.py list-animals member@example.com permit-demo

# A new user gets the member role, so the same.
uv run python util.py create-user "user@example.com" "Pass123" --animal fox
uv run python util.py list-animals "user@example.com" "Pass123"
```

Now open the policy editor in Permit, tick `list` on `animals` for the `member` role, save, and
run the last command again: it lists the animals.

The same calls with `curl`:

```sh
TOKEN=$(curl -s http://localhost:8080/v1/graphql -H 'Content-Type: application/json' \
  -d '{"query":"mutation { login(email: \"admin@example.com\", password: \"permit-demo\") { token } }"}' \
  | python3 -c 'import json,sys; print(json.load(sys.stdin)["data"]["login"]["token"])')
curl -s http://localhost:3000/animals -H "Authorization: Bearer $TOKEN"
```

`/animals` answers 401 without a valid token, 403 when Permit denies, 503 when the PDP does not
answer, and the list otherwise.

## Screenshots

The example has no front end of its own; these are Hasura's console on `HASURA_PORT`.

| | |
| --- | --- |
| ![The signup action in Hasura's console](screenshots/hasura-signup-action.png) | ![Anonymous clients may call signup](screenshots/hasura-signup-permissions.png) |
| The `signup` action, which Hasura sends to the app | Who may call it: `anonymous` (no token) and `admin` |
| ![Sign-up in GraphiQL without the admin secret](screenshots/signup-as-anonymous.png) | ![Sign-in with a wrong password](screenshots/login-wrong-password.png) |
| Sign-up without the admin secret, as a front end would | Sign-in with a wrong password: `Invalid credentials` |

## Dev mode

Run Postgres, Hasura and the PDP in Docker and the app on your machine, with reload:

1. In `.env`, uncomment `ACTION_BASE_URL=http://host.docker.internal:3000`, so Hasura sends the
   actions to your machine.
2. Start the services and set the example up:

   ```sh
   docker compose up -d db hasura pdp
   uv sync
   uv run python setup_example.py
   ```

3. Start the app:

   ```sh
   uv run flask --app 'app:create_app_from_env()' run --port 3000 --debug
   ```

## Where the code asks Permit

- `app.py`, `signup_handler`: `permit.api.users.sync(...)` with `role_assignments`, so the new user
  exists in Permit with the `member` role. If Permit refuses the user, the app deletes it from
  Hasura again and the sign-up fails, so the two never disagree. The app answers that with a 502,
  and Hasura passes only 4xx messages from an action on to the client, so the client sees
  `internal error` and the app's log has the cause.
- `app.py`, `list_animals`: `permit.check(user_key, "list", "animals")`. The app uses the blocking
  client, `permit.sync.Permit`, which suits Flask.
- `setup_example.py`: creates the `animals` resource, the `admin` and `member` roles and the demo
  users, then checks until the PDP allows the demo admin.

The app sends its Permit writes through the PDP (`proxy_facts_via_pdp=True`), which answers once it
has them, so a user who signs up can sign in and be checked straight away.

The email is the user's key in Permit, which keeps the example short. In production, use a stable
ID that does not change when the user changes their email.

## Checks

```sh
uv sync
uv run ruff format --check . && uv run ruff check . && uv run ty check
uv run pytest
```

The tests run the Flask routes with Permit replaced at the SDK boundary and Hasura kept in memory,
and test the GraphQL client, the setup and `util.py` against fake HTTP responses. CI also audits
`uv.lock` with `pip-audit`, builds the Docker image and runs the end-to-end test.

## End-to-end test

`e2e/test_e2e.py` runs against the whole stack in Docker Compose: Postgres, Hasura with its
migrations and actions, the setup and the app. It calls Hasura's GraphQL endpoint without a token,
as a front end does, and the app's `/animals` with the token Hasura's `login` returned:

- the demo admin signs in and lists the animals (allowed);
- the demo member signs in and gets `403 Not allowed` (denied);
- a new user signs up through Hasura, gets the `member` role in Permit, signs in, and gets `403`;
- signing up twice with one email, a wrong password and a missing token are refused.

In CI no Permit account is needed: `e2e/compose.yml` replaces the PDP and Permit's API with
`e2e/permit_replay.py`, which answers from `e2e/permit_exchanges.json`. That file holds every
request the setup and the app sent to a real PDP and Permit API in a recorded run of the test, with
each answer: the policy writes, the demo users, the new user's sign-up and each `permit.check`. A
request that does not match a recorded one (a different check, role or user) gets a 404, so the
test fails.

```sh
export PERMIT_API_KEY=e2e HASURA_ADMIN_SECRET=e2e-admin-secret JWT_SECRET=$(openssl rand -hex 32)
docker compose -f docker-compose.yml -f e2e/compose.yml up -d --build --wait
uv run pytest e2e
docker compose -f docker-compose.yml -f e2e/compose.yml down -v
```

To run it against your Permit environment instead, start the stack as in "Run it with Docker
Compose" and run `uv run pytest e2e` (it signs up `e2e-user@example.com`, so use a fresh stack).

To record `e2e/permit_exchanges.json` again after a change to what the app or the setup asks
Permit, use an environment made for it, so the recording starts from an empty policy as CI does.
With its `PERMIT_API_KEY` (and `PERMIT_API_URL`) in `.env`:

```sh
docker compose -f docker-compose.yml -f e2e/compose.record.yml down -v
docker compose -f docker-compose.yml -f e2e/compose.record.yml up -d --build --wait
uv run pytest e2e
docker compose -f docker-compose.yml -f e2e/compose.record.yml down -v
```

`e2e/compose.record.yml` runs `e2e/permit_replay.py record` between the services and the real PDP
and API; it writes the file as the requests go through.

## Files

| Path                | What it is                                                     |
| ------------------- | -------------------------------------------------------------- |
| `app.py`            | The Flask app: `/signup` and `/login` (Hasura actions), `/animals` |
| `hasura.py`         | The GraphQL client the app uses, with the admin secret         |
| `config.py`         | Settings from the environment and `.env`                       |
| `setup_example.py`  | The policy and the demo users                                  |
| `util.py`           | The command-line client                                        |
| `hasura/migrations` | The `user` table                                               |
| `hasura/metadata`   | The tracked table and the `signup` and `login` actions         |
| `e2e/`              | The end-to-end test, the stand-in PDP and its recorded exchanges |

Based on Hasura's
[Python Flask action example](https://hasura.io/docs/2.0/actions/codegen/python-flask/).
