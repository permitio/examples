# Python quickstart: a design-sharing API

A [FastAPI](https://fastapi.tiangolo.com) app where users share UI designs and comment on them, with [SQLAlchemy](https://www.sqlalchemy.org) and PostgreSQL for the data and the [Permit.io Python SDK](https://pypi.org/project/permit/) for every authorization decision. It is the full example that the [Python SDK quickstart](https://docs.permit.io/sdk/python/quickstart-python) points to, and it covers:

- an RBAC (role-based access control) policy: what readers, creators and managers may do;
- an ABAC (attribute-based access control) policy: a creator may edit and delete only their own designs, and anyone may edit and delete their own comments;
- a ReBAC (relationship-based access control) policy: the owner of a design may delete every comment on it;
- the policy as code, applied with the Permit Terraform provider.

[![The app's Swagger UI at /docs: the auth, designs and comments routes, with a lock on each route that needs a token](screenshots/swagger-routes.png)](screenshots/swagger-routes.png)

## What's in it

- **The app** (`app/`): an API at http://localhost:8000, with interactive docs (Swagger UI) at http://localhost:8000/docs.
- **A local PDP** (`permitio/pdp-v2`), connected to your Permit environment, which makes the decisions. The ABAC rules need a container PDP: the Cloud PDP doesn't evaluate them ([Cloud PDP capabilities](https://docs.permit.io/concepts/pdp/cloud-pdp-capabilities)).
- **PostgreSQL**, for the users, designs and comments.
- **`setup`**: a one-shot service that applies `terraform/main.tf` to your Permit environment, creates the tables, creates the demo users, a demo design and a comment on it (in the database and in Permit), then waits until the PDP answers the demo checks as the policy says. The app starts after it. It is safe to run again: Terraform keeps its state in the `terraform-state` volume, the database rows are created only when missing, and the Permit writes are upserts. It also removes the designs and comments from Permit that the database no longer has, for example after `docker compose down -v`.

## The demo users

Setup creates one user per role, all with the password `permit-demo`:

| User                  | Role      | May                                                                                             |
| --------------------- | --------- | ----------------------------------------------------------------------------------------------- |
| `reader@example.com`  | `reader`  | read designs and comments, comment, edit and delete their own comments                          |
| `creator@example.com` | `creator` | also create designs, edit and delete their own designs, and delete any comment on their designs |
| `manager@example.com` | `manager` | do anything to any design or comment                                                            |

Setup also creates the design "Landing page" by `creator@example.com`, with a comment by `reader@example.com`. `POST /auth/signup` adds more users: it creates the user here and in Permit, and assigns the role you pick. Picking your own role is a shortcut for the demo; a real app would assign roles another way.

## The policy

`terraform/main.tf` holds the whole policy. Setup applies it, or apply it yourself with `terraform apply` (see [Run it in dev mode](#run-it-in-dev-mode)).

- **Resources**: `design` (actions `create`, `read`, `edit`, `delete`; attribute `creator`) and `comment` (the same actions; attribute `author`).
- **RBAC**, roles in the `default` tenant:

  |           | `design`                   | `comment`                  |
  | --------- | -------------------------- | -------------------------- |
  | `reader`  | read                       | create, read               |
  | `creator` | create, read               | create, read               |
  | `manager` | create, read, edit, delete | create, read, edit, delete |

- **ABAC**: the user sets `readers` and `creators` hold the users with that role. The resource set `own_design` holds the designs whose `creator` is the user's key, and `own_comment` the comments whose `author` is. Creators may edit and delete `own_design`; readers and creators may edit and delete `own_comment`.
- **ReBAC**: a design is the `parent` of each comment on it. When a user creates a design, the app gives them the `owner` role on that design, and `owner` on a design derives the `moderator` role, which may delete, on every comment whose parent it is.

The app sends every check with the resource's key and attributes, for example:

```python
await permit.check(
    "creator@example.com",
    "delete",
    {
        "type": "comment",
        "key": "2",
        "tenant": "default",
        "attributes": {"author": "reader@example.com"},
    },
)
```

The PDP allows it if any rule does: the role (RBAC), the attributes (ABAC), or a role derived through the design (ReBAC).

## Requirements

- Docker with Compose.
- A Permit.io environment made for this example, and its environment API key (Settings > API Keys). Setup writes the policy into it.
- For dev mode: [uv](https://docs.astral.sh/uv/) 0.13.12 or later (it installs Python 3.13), and Terraform 1.5.7 or later.

## Run it with Docker Compose

1. Copy the settings: `cp .env.example .env`, then set `PERMIT_API_KEY`.
2. Build and start the PDP, the database, the setup and the app: `docker compose up --build`
3. Open http://localhost:8000/docs.

The app starts once setup has finished, which is when the PDP answers as the policy says. The PDP gets a policy change a few seconds after Permit stores it; if it still answers otherwise after a minute, setup fails and says which answer differs. `APP_PORT`, `PDP_PORT` and `DB_PORT` in `.env` change the host ports (default 8000, 7766 and 5432). For a Permit backend running on your machine, set `PERMIT_API_URL=http://host.docker.internal:8000` and another `APP_PORT`.

To start over: `docker compose down -v` removes the database and the Terraform state. The policy stays in your Permit environment; setup finds it there and skips Terraform the next time.

## Try it

In the Swagger UI (http://localhost:8000/docs):

1. **Sign in** with `POST /auth/signin` as `reader@example.com`, password `permit-demo`. Copy the `access_token`, press **Authorize** at the top of the page and paste it.
2. **RBAC, denied**: `POST /designs` with a title. A reader may not create designs: 403 `Permit denied reader@example.com the action 'create' on this design`.
3. **Comment**: `GET /designs` lists the demo design; `POST /designs/{design_id}/comments` adds a comment to it. Every role may comment.
4. Sign in as `creator@example.com` and authorize with the new token.
5. **RBAC, allowed**: `POST /designs` creates a design. The app writes it to Permit as a resource instance, with its `creator`, and gives you the `owner` role on it.
6. **ReBAC**: `DELETE /comments/{comment_id}` on the reader's comment on the demo design. The creator didn't write it, but owns the design it is on: 204.
7. **ABAC, allowed**: `PATCH /designs/{design_id}` with a new title, on the design you created: 200. Its `creator` attribute is your key.
8. **ABAC, denied**: sign in as `manager@example.com`, create a design, then sign in as the creator again and try `PATCH` or `DELETE` on the manager's design: 403. A creator may change only the designs whose `creator` is their key; the manager may change any design.

With curl:

```
token=$(curl -s localhost:8000/auth/signin -H 'Content-Type: application/json' \
  -d '{"email": "creator@example.com", "password": "permit-demo"}' | jq -r .access_token)
curl -s localhost:8000/designs -H "Authorization: Bearer $token"
curl -s localhost:8000/designs -H "Authorization: Bearer $token" -H 'Content-Type: application/json' \
  -d '{"title": "Checkout", "description": "First draft"}'
```

## Screenshots

The Swagger UI at `/docs`, signed in as each demo user, against a local PDP:

| | |
| --- | --- |
| ![Every route in the Swagger UI](screenshots/swagger-routes.png) | ![The reader lists the designs: 200](screenshots/reader-list-designs.png) |
| Every route. The lock marks the routes that need a token. | `reader`: `GET /designs`, 200. |
| ![The reader may not create a design: 403](screenshots/reader-create-design-denied.png) | ![The creator creates a design: 201](screenshots/creator-create-design.png) |
| `reader`: `POST /designs`, 403 (RBAC). | `creator`: `POST /designs`, 201 (RBAC). |
| ![The creator may not edit the manager's design: 403](screenshots/creator-edit-managers-design-denied.png) | ![The manager edits the creator's design: 200](screenshots/manager-edit-any-design.png) |
| `creator`: `PATCH` on the manager's design, 403 (ABAC). | `manager`: `PATCH` on the creator's design, 200 (RBAC). |
| ![The creator may not edit the reader's comment: 403](screenshots/creator-edit-readers-comment-denied.png) | ![The creator deletes the reader's comment on their design: 204](screenshots/creator-delete-comment-on-own-design.png) |
| `creator`: `PATCH` on the reader's comment on their own design, 403. | `creator`: `DELETE` on that comment, 204 (ReBAC: the design's owner moderates its comments). |

## The API

| Route                                | Who may                                                                |
| ------------------------------------ | ---------------------------------------------------------------------- |
| `POST /auth/signup`                  | anyone: creates the user here and in Permit, with the role in the body |
| `POST /auth/signin`                  | anyone: returns a token for `Authorization: Bearer`                    |
| `GET /designs`                       | every role                                                             |
| `POST /designs`                      | creators and managers                                                  |
| `GET /designs/{design_id}`           | every role                                                             |
| `PATCH /designs/{design_id}`         | managers, and the design's creator (ABAC)                              |
| `DELETE /designs/{design_id}`        | managers, and the design's creator (ABAC); deletes its comments too    |
| `GET /designs/{design_id}/comments`  | every role                                                             |
| `POST /designs/{design_id}/comments` | every role                                                             |
| `PATCH /comments/{comment_id}`       | managers, and the comment's author (ABAC)                              |
| `DELETE /comments/{comment_id}`      | managers, the comment's author (ABAC), and the design's owner (ReBAC)  |

A denied check answers 403, a PDP that doesn't answer within 5 seconds 503, and a Permit API write that fails 502, with nothing saved in the database.

## Run it in dev mode

1. Install: `uv sync`
2. Copy the settings: `cp .env.example .env`, then set `PERMIT_API_KEY`.
3. Start the PDP and the database: `docker compose up -d pdp db`
4. Run the setup from your machine: `uv run python -m app.setup`. It runs `terraform` from your `PATH` and keeps the state in `terraform/terraform.tfstate`, both ignored by git.
5. Start the app with reload on change: `uv run uvicorn app.main:app --reload`, then open http://localhost:8000/docs.

The app and the setup read `.env` and find the PDP at `PERMIT_PDP_URL` (default http://localhost:7766) and the database at `DATABASE_URL`.

To apply the policy with Terraform yourself instead:

```
export TF_VAR_permit_api_key=<your environment API key>
terraform -chdir=terraform init -backend-config=path=terraform.tfstate
terraform -chdir=terraform apply
```

## Where the application asks Permit

Every line that calls Permit carries a `# Permit check:`, `# Permit read:` or `# Permit write:` comment:

```
git grep -n "# Permit \(check\|read\|write\):" app
```

- `app/authz.py` creates the client (`Permit(token=..., pdp=..., api_url=...)`) and holds `require()`, the one place the app calls `permit.check()`: each route calls it once, before it reads or changes anything.
- `app/routers/auth.py` syncs a new user to Permit and assigns their role.
- `app/routers/designs.py` and `app/routers/comments.py` write the facts the ABAC and ReBAC rules need: a resource instance for each design and comment with its `creator` or `author`, the `owner` role on a new design, and the `parent` relation from a design to each comment on it. They write to Permit before they commit to the database, so a Permit write that fails leaves the database unchanged. A write that fails halfway can leave a resource instance in Permit; setup removes those the next time it runs.
- The client sends these writes through the PDP (`proxy_facts_via_pdp=True`), which answers once it has them, so a check right after a write sees it.
- `app/setup.py` writes the demo users and data, and checks the policy with the PDP.

## Checks

```
uv run ruff format --check .
uv run ruff check .
uv run ty check
uv run pytest
```

The tests run the API against SQLite in memory, with Permit replaced at the SDK boundary by a fake that records each check and write. `tests/test_live.py` runs the [Try it](#try-it) walkthrough, every route as every demo user, against a running stack instead; it is skipped unless `LIVE_APP_URL` is set:

```
docker compose up -d --build
LIVE_APP_URL=http://localhost:8000 uv run pytest tests/test_live.py
```

### Tests in the browser

`tests/visual/test_swagger_ui.py` drives the Swagger UI in Chromium ([Playwright](https://playwright.dev/python/)) as each demo user: it signs in and authorizes on the page, runs the routes with **Try it out**, and checks the status and message the page shows (a 403 for each denied action). It fails on a browser console error, a failed request, or an error response other than those 403s, and is skipped unless `LIVE_APP_URL` is set. CI runs it, with `tests/test_live.py`, against a stack without Permit: `tests/visual/compose.ci.yml` replaces the PDP with `tests/visual/mock_pdp.py`, which decides from `tests/visual/pdp_policy.json` (the policy of `terraform/main.tf`), and has setup skip Terraform. To run it the same way:

```
uv run playwright install chromium
PERMIT_API_KEY=unused docker compose -f docker-compose.yml -f tests/visual/compose.ci.yml up -d --build --wait
LIVE_APP_URL=http://localhost:8000 uv run pytest tests/visual tests/test_live.py
docker compose -f docker-compose.yml -f tests/visual/compose.ci.yml down -v
```

Against your own stack and Permit environment, start it with `docker compose up -d --build` and run the same `pytest` command. Add `--headed` to watch, or `--screenshot only-on-failure --tracing retain-on-failure` to keep a screenshot and a trace of each failure in `test-results/`.

CI runs the checks above, the browser test, a `pip-audit` of `uv.lock`, a Terraform format and validate check, and the Docker build on every push and pull request that changes this folder (`.github/workflows/python-quickstart.yaml`).

## License

This folder is licensed under Apache-2.0 (see [LICENSE](LICENSE)); the rest of the repository is MIT.
