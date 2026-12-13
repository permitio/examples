# Authorization in FastAPI with Permit.io

![The API's Swagger UI: list, create, get, update and delete tasks](screenshots/swagger-tasks.png)

A to-do API in [FastAPI](https://fastapi.tiangolo.com) whose endpoints share one generic
authorization dependency. `authorize` takes the resource type from the path, the action from the
HTTP method and the resource's attributes from the request, and asks [Permit.io](https://www.permit.io)'s
policy decision point (PDP). The policy lives in Permit, so changing who may do what, from roles
(RBAC) to attribute rules (ABAC), needs no change to the code.

This is the app from the blog post
[How to Implement Authorization into a FastAPI Application](https://www.permit.io/blog/implement-authorization-in-fastapi),
which walks through it step by step. Here a setup service writes the post's policy for you.

## What's in it

- `main.py`: the API. `authenticate` reads the bearer token, `authorize` (a dependency) and
  `check_permission` ask Permit. The tasks live in memory, with ids that never change.
- `policy.py`: the post's policy and its two users, as data.
- `setup_permit.py`: writes them to your Permit environment, then waits until the PDP answers as
  the policy says. It creates what is missing and updates what is there, so it is safe to run
  again. When the Permit API answers with a server error, it writes everything again, up to 3
  times.
- A local PDP (`permitio/pdp-v2`), connected to your Permit environment, which makes the decisions.

The bearer token is a mock, as in the post: it is the user's email, and nothing checks it. A real
app verifies a token from its identity provider in `authenticate`.

## The endpoints

| Endpoint                 | Who may call it                                     | How it is checked                                 |
| ------------------------ | --------------------------------------------------- | ------------------------------------------------- |
| `GET /tasks`             | everyone                                            | not checked                                       |
| `GET /tasks/{task_id}`   | everyone                                            | not checked                                       |
| `POST /tasks`            | `admin`                                             | `authorize`: `post` on `tasks`, the body as attributes |
| `PUT /tasks/{task_id}`   | every signed-in user; the owner stays the same      | a bearer token only                               |
| `DELETE /tasks/{task_id}` | the task's owner, once the task is checked (done)  | `check_permission`: `delete` on `tasks`, the stored task as attributes |

Permit's denial is a `403` with `{"detail": "Not authorized"}`. A request without a token is a
`401`, and a PDP that does not answer is a `503`.

## The policy

`policy.py` holds it; this is what `setup_permit.py` writes. It is the policy the post builds in
the Permit console, ABAC step included.

- **Resource** `tasks`: actions `get`, `post`, `put` and `delete`; attributes `owner` (string) and
  `checked` (bool).
- **Roles**: `admin` may `get`, `post` and `put` tasks; `user` may `get` them.
- **Resource set** `Owned_and_Checked_Tasks`: tasks whose `owner` equals the user's key and whose
  `checked` is true. Both roles may `delete` the tasks in it, and no role may delete any other task.

![The policy editor: admin and user, with delete only on Owned and Checked Tasks](screenshots/console-policy.png)

![The resource set's conditions: resource.owner equals user.key, and resource.checked is true](screenshots/console-resource-set.png)

The delete rule matches on attributes, which the
[Cloud PDP](https://docs.permit.io/concepts/pdp/cloud-pdp-capabilities) does not evaluate. That
is why the example runs its own PDP.

**Users**, each with exactly its one role in the `default` tenant (setup removes any other role it
has there):

| User (and bearer token) | Role    |
| ----------------------- | ------- |
| `admin@permit-todo.app` | `admin` |
| `user@permit-todo.app`  | `user`  |

The app starts with three tasks: `Task 1` and `Task 3` (the admin's, not checked) and `Task 2`
(the user's, checked).

## Requirements

- Docker with Compose.
- A Permit account and an environment API key (Settings > API Keys in the
  [Permit dashboard](https://app.permit.io)). Setup writes the policy to that environment, so use
  one made for this example.

## Run it with Docker Compose

```sh
git clone https://github.com/permitio/examples.git
cd examples/fastapi-middleware
cp .env.example .env    # then set PERMIT_API_KEY
docker compose up --build
```

Compose starts the PDP and runs `setup`, which writes the policy and the users and waits until the
PDP answers as the policy says. Then it starts the API on <http://localhost:8000>, whose Swagger UI
is at <http://localhost:8000/docs>. `docker compose logs setup` shows each object setup created or
updated. Stop it with `docker compose down`.

To use a local Permit backend instead of Permit's cloud, set
`PERMIT_API_URL=http://host.docker.internal:8000` and pick another `APP_PORT`.

## Try it

The post's walkthrough, with `curl` in a second terminal. Everyone may list the tasks:

```sh
curl http://localhost:8000/tasks
```

Creating a task needs a token (`401` without one) and the `admin` role. As the admin, it creates
task 4, which the admin owns:

```sh
curl -X POST http://localhost:8000/tasks \
    -d '{"title": "New Task", "checked": "true"}' \
    -H "Authorization: Bearer admin@permit-todo.app" \
    -H 'Content-Type: application/json'
```

![Swagger UI: the admin's POST /tasks answers 200 with task 4](screenshots/admin-create-allowed.png)

The same request as the user is denied:

![Swagger UI: the user's POST /tasks answers 403, Not authorized](screenshots/user-create-denied.png)

Any signed-in user may update a task. Here the user unchecks the admin's task 4:

```sh
curl -X PUT http://localhost:8000/tasks/4 \
    -d '{"title": "New Task", "checked": "false"}' \
    -H "Authorization: Bearer user@permit-todo.app" \
    -H 'Content-Type: application/json'
```

Now the admin may not delete task 4, because it is not checked:

```sh
curl -X DELETE http://localhost:8000/tasks/4 \
    -H "Authorization: Bearer admin@permit-todo.app"
```

![Swagger UI: the admin's DELETE /tasks/4 answers 403 while the task is not checked](screenshots/admin-delete-not-done-denied.png)

Check it again (`PUT` with `"checked": "true"`) and the same delete succeeds, because the task is
the admin's and done. The user may never delete it, and may delete their own `Task 2`.

![Swagger UI: once task 4 is checked, the admin's DELETE /tasks/4 answers 200](screenshots/admin-delete-done-allowed.png)

## Run it in dev mode

Needs [uv](https://docs.astral.sh/uv/) and the PDP from Compose:

```sh
uv sync
docker compose up -d pdp
uv run python setup_permit.py      # writes the policy and the users, waits for the PDP
uv run uvicorn main:app --reload
```

Dev mode reads `.env` in this folder; `PERMIT_PDP_URL=http://localhost:7766` points it at the PDP
that Compose publishes (`PDP_PORT`).

## Checks

```sh
uv run ruff format --check . && uv run ruff check .
uv run ty check
uv run pytest
```

`pytest` runs the unit tests: the endpoints against a fake Permit client, the setup against a fake
Permit API, and the mock PDP's policy against `policy.py`. `tests/test_live.py` (the walkthrough
above, over HTTP) and `tests/visual/` (a Playwright test of the Swagger UI) run against a running
stack when `LIVE_APP_URL` is set. CI runs them with `tests/visual/mock_pdp.py` in place of the PDP:

```sh
uv run playwright install chromium
export PERMIT_API_KEY=unused COMPOSE_FILE=docker-compose.yml:tests/visual/compose.ci.yml
docker compose up --detach --build --wait
LIVE_APP_URL=http://localhost:8000 uv run pytest tests/visual tests/test_live.py
docker compose down -v
```

Against your own Permit environment, run `docker compose up --build` and the same `pytest` command.

## Credits

Written by [Gabriel Manor](https://github.com/gemanor) for the blog post above, first published in
[permitio/permit-fastapi-example](https://github.com/permitio/permit-fastapi-example). This
version updates the dependencies and adds the setup service, the local PDP, stable task ids, the
`401`/`404`/`503` answers and the tests.

## License

Apache-2.0, as the original repository. See [LICENSE](LICENSE).
