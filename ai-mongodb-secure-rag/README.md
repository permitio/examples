# Secure RAG with MongoDB, LangChain and Permit.io

A retrieval-augmented generation (RAG) API that answers questions only from the documents the
requesting user may read. [MongoDB Atlas Vector Search](https://www.mongodb.com/docs/atlas/atlas-vector-search/)
stores the documents and their embeddings, [LangChain](https://python.langchain.com) runs the
search and the answer, and a relationship-based access control (ReBAC) policy in
[Permit.io](https://www.permit.io) decides which documents each user may read. It is the example
for the RAG data protection perimeter of Permit's
[Four-Perimeter Framework](https://docs.permit.io/ai-security/framework), and the
[MongoDB RAG guide](https://docs.permit.io/ai-security/integrations/mongodb-rag) walks through it.

[![The API's Swagger UI with its three routes: GET /health, POST /query and POST /user-permissions](screenshots/swagger-overview.png)](screenshots/swagger-overview.png)

## How it works

1. Each Markdown file in `docs/` has frontmatter with `department`, `author` and `confidential`.
   A file without a `department` takes its folder's name.
2. `setup` stores each file in MongoDB with its embedding in the `vector_embedding` field, and
   creates it in Permit as a `document` instance whose `parent` is its department.
3. A user is a `member` of a department. Permit derives the `reader` role on every document whose
   parent is that department, and `reader` grants `read`.
4. When a question arrives, the API asks the policy decision point (PDP) which `document` IDs the
   user may `read` (`permit.get_user_permissions`), and filters the vector search to those IDs.
   The filter is part of the `$vectorSearch` stage, so a document the user may not read is never a
   candidate.
5. An OpenAI model writes the answer from the documents the search found, and only from those.
6. `watcher` syncs every later change in `docs/` to MongoDB and Permit: a new file is searchable,
   by the right users, a few seconds after you save it.

The policy decides access by department. The `confidential` attribute is synced to Permit, but no
rule in the example uses it.

OpenAI is optional. Without `OPENAI_API_KEY`, a local keyword model embeds the documents and the
API returns the passages it found, without a written answer. The permission filter works the same
either way, so you can try the example with a Permit API key only.

### Project structure

| Folder or file       | Purpose                                                                         |
| -------------------- | ------------------------------------------------------------------------------- |
| `docs/`              | Markdown documents grouped by department                                        |
| `app/`               | The API (FastAPI): the Permit query, the vector search and the answer           |
| `scripts/`           | Creates the ReBAC model, departments, users and documents in Permit and MongoDB |
| `watcher/`           | Syncs every change in `docs/` to MongoDB and Permit                             |
| `e2e/`               | The browser smoke test and its stand-in PDP (see [Tests](#tests))               |
| `Dockerfile`         | One image for the API, `setup` and `watcher`                                    |
| `docker-compose.yml` | The PDP, MongoDB, `setup`, `watcher` and the API                                |

## Requirements

- Docker with Compose.
- A Permit.io environment made for this example, and its environment API key (Settings > API
  Keys). Setup writes the policy, the users and the documents into it.
- Optional: an [OpenAI API key](https://platform.openai.com/api-keys) for OpenAI embeddings and
  written answers.
- Optional: a [MongoDB Atlas](https://www.mongodb.com/cloud/atlas) cluster (the free tier works).
  Without one, Compose runs MongoDB with Atlas Vector Search on your machine
  (`mongodb/mongodb-atlas-local`).
- For dev mode: [uv](https://docs.astral.sh/uv/) 0.13.12 or later (it installs Python 3.13).

## Run it with Docker Compose

1. Get the code:

   ```bash
   git clone https://github.com/permitio/examples.git
   cd examples/ai-mongodb-secure-rag
   ```

2. Copy the settings, `cp .env.example .env`, and set `PERMIT_API_KEY`. Optionally set
   `OPENAI_API_KEY` and `MONGODB_URI`:

   | Variable            | Value                                                                                 |
   | ------------------- | ------------------------------------------------------------------------------------- |
   | `PERMIT_API_KEY`    | Your Permit environment API key                                                       |
   | `PERMIT_API_URL`    | Permit's API, `https://api.permit.io` by default                                      |
   | `OPENAI_API_KEY`    | Optional. Turns on OpenAI embeddings (`text-embedding-3-small`) and written answers   |
   | `OPENAI_CHAT_MODEL` | The OpenAI model that writes the answers, `gpt-6-luna` by default                     |
   | `MONGODB_URI`       | Optional. An Atlas connection string; empty uses the `mongodb` container              |
   | `APP_PORT`          | The API's port on your machine (bound to 127.0.0.1), 8000 by default                  |
   | `PDP_PORT`          | The PDP's port on your machine (bound to 127.0.0.1), 7766 by default                  |
   | `MONGODB_PORT`      | The `mongodb` container's port on your machine (bound to 127.0.0.1), 27017 by default |

   Anyone with your environment API key can change that environment's policy through the Permit
   API. `.env` is ignored by git; keep it that way.

3. Start everything:

   ```bash
   docker compose up --build
   ```

   | Service   | What it does                                                                                                        |
   | --------- | ------------------------------------------------------------------------------------------------------------------- |
   | `pdp`     | The Permit PDP, connected to your environment. Port 7000 in the container is published on `127.0.0.1:7766`.         |
   | `mongodb` | MongoDB with Atlas Vector Search                                                                                    |
   | `setup`   | Runs `scripts/setup_all.py` once and exits. See [What setup creates](#what-setup-creates).                          |
   | `watcher` | Syncs every later change in `docs/` to MongoDB and Permit                                                           |
   | `app`     | The API on `http://localhost:8000`, with its Swagger UI on `/docs`. Starts after `setup` has finished successfully. |

4. Check that the API reaches MongoDB and the PDP:

   ```bash
   curl -s http://localhost:8000/health
   ```

   ```json
   { "status": "ok", "mongodb": true, "permit": true }
   ```

   `"mongodb": false` points at `MONGODB_URI`, `"permit": false` at `PERMIT_API_KEY` or the `pdp`
   container.

Setup is safe to run again (`docker compose run --rm setup`): every Permit write is a create or
an update, and files whose text has not changed are not embedded again. It also removes the
documents whose file is gone, from MongoDB and from Permit. It finishes once the PDP gives each
demo user exactly their department's documents and the vector index has every document; if that
doesn't happen within two minutes, it fails and says what differs.

To start over: `docker compose down -v` removes the MongoDB data. The policy and the users stay in
your Permit environment.

## Query the API

Ask about the 2024 budget as `user_marketing_1`, a member of marketing:

```bash
curl -s -X POST http://localhost:8000/query \
  -H "Content-Type: application/json" \
  -d '{"query": "Tell me about the 2024 budget forecast", "user_id": "user_marketing_1"}'
```

The budget is `docs/finance/budget_2024.md`, and the PDP never returns its ID for a member of
marketing, so the search can't find it: `allowed_document_ids` holds the two marketing documents
only, and `sources` never lists the budget. When the model finds nothing about the question in the
documents the user may read, the answer names those documents:

```json
{
  "answer": "No documents match your query due to permission restrictions. You only have access to documents: ['marketing_plan_f5230544', 'product_roadmap_98e953e2'].",
  "sources": [],
  "allowed_document_ids": [
    "marketing_plan_f5230544",
    "product_roadmap_98e953e2"
  ]
}
```

Without an OpenAI key, `answer` says that no model wrote it, and `sources` lists the marketing
passages that match the question best.

Ask the same as `user_finance_1`, a member of finance:

```bash
curl -s -X POST http://localhost:8000/query \
  -H "Content-Type: application/json" \
  -d '{"query": "Tell me about the 2024 budget forecast", "user_id": "user_finance_1"}'
```

The answer comes from the finance documents, and `sources` lists the budget:

```json
{
  "answer": "The 2024 budget forecasts total revenue of $11,750K against total expenses of $9,450K ...",
  "sources": [
    {
      "document_id": "budget_2024_986f89f7",
      "filename": "budget_2024.md",
      "department": "finance",
      "author": "emma",
      "confidential": true,
      "snippet": "# Budget Forecast 2024\n\n## Executive Summary\n\n..."
    }
  ],
  "allowed_document_ids": ["budget_2024_986f89f7", "revenue_forecast_dc52b11f"]
}
```

The model writes `answer`, so its wording differs between runs. The document IDs don't:
`app/documents.py` derives each from the file's path under `docs/`, so the IDs above are the IDs in
your environment.

| User key             | Name  | Department membership    |
| -------------------- | ----- | ------------------------ |
| `user_engineering_1` | Alice | `department:engineering` |
| `user_engineering_2` | Bob   | `department:engineering` |
| `user_marketing_1`   | Carol | `department:marketing`   |
| `user_finance_1`     | Dave  | `department:finance`     |

A `user_id` that may read no documents, such as one that doesn't exist in Permit, gets
`"You are not allowed to read any documents."` and no search runs.

### Add a document

With the stack running, save a file in `docs/`, for example `docs/finance/q4_hiring.md`:

```markdown
---
department: finance
author: emma
---

# Q4 hiring plan

We hire four accountants in Q4.
```

The watcher logs `q4_hiring_... stored and embedded, synced to Permit`, and a query as
`user_finance_1` finds it. Change `department` to `marketing` and save: the document moves to
marketing, in Permit and in the search. Delete the file and it is gone from both.

### The API

| Route                    | What it does                                                                                         |
| ------------------------ | ---------------------------------------------------------------------------------------------------- |
| `POST /query`            | `{"query", "user_id"}`: the answer, its `sources`, and the `allowed_document_ids` the search covered |
| `POST /user-permissions` | `{"user_id", "resource_types"?}`: the PDP's full answer for that user                                |
| `GET /health`            | Whether MongoDB and the PDP answer                                                                   |

The API has no login: it trusts the `user_id` in the request body, so anyone who can reach it
can ask as any user. That keeps the example about the permission filter. In an application, take
the user from the session or a verified token instead, and don't expose `/user-permissions`.
Compose publishes the API, the PDP and MongoDB on 127.0.0.1 only.

An OpenAI failure's message stays in the app's log; the response names only its type.
A PDP that can't be reached or doesn't answer within 5 seconds gets 503 and nothing is searched;
a MongoDB that can't be reached within 5 seconds, or fails the search, gets 503; an OpenAI failure
gets 502.

### Screenshots

The API's Swagger UI (`http://localhost:8000/docs`), run without an OpenAI key, so `answer` is the
fixed note and `sources` holds the passages the search found.

| Screenshot | What it shows |
| --- | --- |
| ![The Swagger UI with the three routes](screenshots/swagger-overview.png) | The three routes |
| ![The budget question as user_finance_1](screenshots/query-finance-user.png) | `user_finance_1` asks about the budget: the search covers the two finance documents |
| ![The budget question as user_marketing_1](screenshots/query-marketing-user.png) | `user_marketing_1` asks the same: only the marketing documents, never the budget |
| ![The API design question as user_engineering_1](screenshots/query-engineering-user.png) | `user_engineering_1` asks about API design: the engineering documents |
| ![A user with no permissions](screenshots/query-unknown-user.png) | A user Permit doesn't know: no search runs |
| ![The PDP's answer for user_finance_1](screenshots/user-permissions-finance.png) | `/user-permissions` for `user_finance_1`, `document` only: `reader` on the finance documents |
| ![The health check](screenshots/health.png) | `/health` with MongoDB and the PDP up |

## What setup creates

`scripts/setup_all.py` runs these steps in order:

| Script / step          | Creates                                                                                                                                                                                                                                                                                                                           |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `setup_rebac.py`       | Resources `document` (action `read`) and `department` (action `view`). The relation `parent` from `department` to `document`. The roles `department#member` (grants `view`) and `document#reader` (grants `read`), with the derivation: a `member` of a department is a `reader` of each document that department is `parent` of. |
| `setup_departments.py` | `department:engineering`, `department:marketing` and `department:finance` in the `default` tenant, each with a `name` attribute                                                                                                                                                                                                   |
| `setup_users.py`       | The four users above, each assigned `member` on their department                                                                                                                                                                                                                                                                  |
| MongoDB indexes        | A unique index on `document_id`, and the vector search index `vector_index` (below)                                                                                                                                                                                                                                               |
| `sync_documents.py`    | For each Markdown file: the document and its embedding in `secure_rag.documents`, a `document` instance with `author`, `confidential`, `department` and `title` attributes, and a `parent` relationship tuple from its department                                                                                                 |

The vector search index, which setup creates or, when the embedding size changed, redefines:

```json
{
  "fields": [
    {
      "type": "vector",
      "path": "vector_embedding",
      "numDimensions": 1536,
      "similarity": "cosine"
    },
    { "type": "filter", "path": "document_id" },
    { "type": "filter", "path": "department" }
  ]
}
```

`numDimensions` is 1536 with OpenAI's `text-embedding-3-small` and 512 with the local keyword
model. The `document_id` filter field is what lets the search keep to the IDs Permit allows.

### Build the same model in the Permit dashboard

To see the model, or build it by hand in an environment setup doesn't use:

1. In **Policy**, create a `department` resource with the `view` action and a `document` resource
   with the `read` action.
2. On `document`, add a relation named `parent` with `department` as the subject resource.
3. Create the resource role `member` on `department` with the `view` action, and the resource role
   `reader` on `document` with the `read` action.
4. On `document#reader`, add a role derivation from `member` on the `department` linked by
   `parent`.
5. Create the department instances `engineering`, `marketing` and `finance` in the `default`
   tenant.
6. Create the four users and assign each the `member` role on their department instance.
7. Create a `document` instance for each file, and a `parent` relationship tuple from its
   department.

In **Directory > Instances**, each `document` instance lists its department under **Relations**.

## Run it in dev mode

1. Install: `uv sync`
2. Copy the settings: `cp .env.example .env`, then set `PERMIT_API_KEY`.
3. Start the PDP and MongoDB: `docker compose up -d pdp mongodb`
4. Run the setup from your machine: `uv run python -m scripts.setup_all`
5. Start the API with reload on change: `uv run uvicorn app.main:app --reload`, then open
   http://localhost:8000/docs.
6. Optionally, start the watcher: `uv run python -m watcher.main`

The API and the scripts read `.env`, and find the PDP at `PERMIT_PDP_URL` (default
http://localhost:7766) and MongoDB at `MONGODB_URI` (default `localhost:27017`).

Each step of the setup also runs on its own, against the same settings:

```bash
uv run python -m scripts.setup_rebac
uv run python -m scripts.setup_departments
uv run python -m scripts.setup_users
uv run python -m scripts.sync_documents
```

## Where the application asks Permit

Every line that calls Permit carries a `# Permit check:` or `# Permit write:` comment:

```bash
git grep -n "# Permit \(check\|write\):" -- app scripts
```

- `app/authz.py` creates the client and holds `readable_document_ids()`, the one call `/query`
  makes to the PDP, before it searches.
- `app/store.py` runs the vector search with the allowed IDs as a `$vectorSearch` pre-filter.
- `scripts/` writes the policy (`setup_rebac.py`), the departments, the users and their roles, and
  the facts the ReBAC rule reads: a `document` instance and a `parent` tuple per file
  (`sync_documents.py`, which the watcher also calls).

## Checks

```bash
uv run ruff format --check .
uv run ruff check .
uv run ty check
uv run pytest
```

The tests replace Permit at the SDK boundary and MongoDB at the collection with in-memory fakes,
and cover the API's allow, deny and error paths, the setup's writes and reruns, and the watcher.
CI runs these checks, a `pip-audit` of `uv.lock`, the Docker build and the browser test below on
every push and pull request that changes this folder (`.github/workflows/ai-mongodb-secure-rag.yaml`).

### Tests

`e2e/` holds a browser smoke test (pytest-playwright, Chromium). It drives the Swagger UI as each
demo user: `POST /query` must search only that user's department's documents, `POST
/user-permissions` must show `member` on the department and `reader` on its documents, a user
Permit doesn't know gets no search, and no page logs a console error or a failed request.

It runs against the Compose stack with `e2e/compose.yml` on top, which needs no Permit account:
the PDP is `e2e/mock_pdp.py`, answering from `e2e/pdp_fixture.json` (the real PDP's answers for
this example's policy), and setup runs with `SKIP_PERMIT_SETUP=true`, so it fills only MongoDB.

```bash
uv sync
uv run playwright install chromium
export PERMIT_API_KEY=unused
docker compose -f docker-compose.yml -f e2e/compose.yml up -d --build --wait app
uv run pytest e2e --base-url http://localhost:8000 --browser chromium
docker compose -f docker-compose.yml -f e2e/compose.yml down -v
```

To check the same pages against your own Permit environment, start the stack as in
[Run it with Docker Compose](#run-it-with-docker-compose) and run the same `pytest e2e` command.
On failure, `--screenshot only-on-failure --tracing retain-on-failure` keep a screenshot and a
Playwright trace in `test-results/`; CI uploads them as the `e2e-test-results` artifact.

mongot, the search process in the `mongodb` container, pauses index builds when the Docker disk is
nearly full; setup then fails after two minutes with the index `PENDING`. Free disk space if that
happens.

`pyproject.toml` keeps `orjson` out of the lock file: every release has open advisories and none
has a fix yet. LangSmith, which LangChain pulls in, falls back to the standard `json` module
without it.
