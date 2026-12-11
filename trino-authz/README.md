# Trino authorization with Permit

[Trino](https://trino.io) runs every query through the Permit policy decision point (PDP). Trino's
Open Policy Agent (OPA) access control plugin asks the PDP's `/trino/*` routes whether the user may
run each operation, which row filters apply to each table, and which columns to mask. The PDP
answers from the policy in your Permit environment.

The example is a small project management app on PostgreSQL. The app sends every query to Trino as
the user you pick, so the same `SELECT * FROM projects` returns all rows, filtered and masked rows,
or an access denied error, depending on that user's Permit role.

[![The app queried as Ada Admin: all four projects and all seven tasks, with full descriptions](screenshots/admin-full-access.png)](screenshots/admin-full-access.png)

It is the runnable companion to
[Enforce Trino access control with Permit.io](https://docs.permit.io/integrations/database-access-control/trino-integration).

```mermaid
sequenceDiagram
  autonumber
  actor User
  participant App as Web app
  participant Trino
  participant PDP as Permit PDP
  participant Postgres as PostgreSQL

  User ->> App: Pick a user, open the dashboard
  App ->> Trino: SELECT * FROM projects (X-Trino-User: alice)
  Trino ->> PDP: /trino/allowed (ExecuteQuery, SelectFromColumns, ...)
  Trino ->> PDP: /trino/row-filter and /trino/batch-column-masking
  PDP ->> Trino: allow, status = 'active', description masked
  Trino ->> Postgres: The filtered query
  Postgres ->> Trino: Rows
  Trino ->> App: Rows with masked descriptions
```

## Personas

`setup` creates these users, roles and permissions in your Permit environment. The user key is the
Trino user name.

| User    | Role     | What Trino returns                                                                  |
| ------- | -------- | ----------------------------------------------------------------------------------- |
| `admin` | `admin`  | Every project and task, with full descriptions. May insert, update and delete.      |
| `bob`   | `editor` | Every project and task. May insert and update; the role has no `DeleteFromTable`.   |
| `alice` | `viewer` | Active projects only, no to-do tasks, descriptions cut to 10 characters. Read only. |
| `dave`  | none     | Nothing: Trino refuses every query (`Access Denied: Cannot execute query`).         |

The viewer's row filters and masks come from [trino-authz.yaml](trino-authz.yaml), which the PDP
loads on startup. Its permissions in Permit turn them on: `filter_only_active` on the projects
table, `filter_out_todo` on the tasks table, and `AddColumnMask` on both.

## Run it with Docker Compose

You need Docker and a Permit account.

1. Create a Permit environment for this example (see
   [Policy isolation](https://docs.permit.io/integrations/database-access-control/trino-integration#policy-isolation))
   and copy its API key. `setup` replaces the permissions of the environment's `admin`, `editor`
   and `viewer` roles.
2. From this folder:

   ```bash
   cp .env.example .env    # then set PERMIT_API_KEY
   docker compose up --build
   ```

3. Open <http://localhost:3000> and switch between the users.

Compose starts five services:

| Service    | What it does                                                                                                                 |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `postgres` | The demo database, seeded from [postgres/init-db.sql](postgres/init-db.sql).                                                 |
| `pdp`      | `permitio/pdp-v2` with `PDP_ALLOW_UNAUTHENTICATED_TRINO=True` and `trino-authz.yaml` mounted. Host port 7766.                |
| `setup`    | Writes the Trino resources, the roles and the demo users to Permit ([src/setup/policy.ts](src/setup/policy.ts)), then exits. |
| `trino`    | `trinodb/trino` with [trino/access-control.properties](trino/access-control.properties) pointing at the PDP. Port 8080.      |
| `app`      | The Next.js app. It starts after `setup` succeeds and Trino is healthy.                                                      |

`setup` is safe to run again, for example after you change roles in the Permit dashboard and want
the starting state back: `docker compose run --rm setup`.

Ports and the database password come from `.env` (`APP_PORT`, `PDP_PORT`, `TRINO_PORT`,
`POSTGRES_PASSWORD`). With a Permit backend running on your machine, set
`PERMIT_API_URL=http://host.docker.internal:8000`.

The PDP's Trino routes take requests without an API key, because Trino's OPA plugin sends none,
and Trino and the app take any user name they are given. So Compose publishes the PDP, Trino and
the app on `127.0.0.1` only: only Trino and your machine can reach the PDP. In production, keep
the PDP on a private network that only the Trino coordinator can reach.

Stop everything and delete the database volume with `docker compose down -v`.

## Query Trino yourself

The Trino image includes its CLI. Run a query as any user:

```bash
docker compose exec trino trino --user alice --catalog postgresql --schema public \
  --execute 'SELECT id, status, description FROM projects'
```

`alice` gets the two active projects, with descriptions such as `Modernize ...`. `admin` gets all
four, and `dave` gets `Access Denied: Cannot execute query`. Leave out `--execute` for an
interactive session.

The Trino web UI at <http://localhost:8080> (user `admin`) lists the queries. Every decision shows
in the PDP's log (`docker compose logs pdp`), in Trino's log (`docker compose logs trino`, with
`opa.log-requests=true`), and in the Permit [audit log](https://app.permit.io/audit-log).

## Row filters and column masks

[trino-authz.yaml](trino-authz.yaml) defines the row filters and the column masks:

```yaml
rowFilters:
  trino_table_postgresql_public_projects:
    - action: filter_only_active
      expression: "status = 'active'"

  trino_table_postgresql_public_tasks:
    - action: filter_out_todo
      expression: "status != 'todo'"
    - action: filter_only_high
      expression: "priority = 'high'"

columnMasking:
  trino_table_postgresql_public_projects:
    columns:
      - column_name: description
        view_expression: "CONCAT(SUBSTRING(description, 1, 10), '...')"

  trino_table_postgresql_public_tasks:
    action: AddColumnMask
    columns:
      - column_name: description
        view_expression: "CONCAT(SUBSTRING(description, 1, 10), '...')"
```

For each filter, the PDP checks whether the user has the filter's `action` on the table resource,
and returns the expression of every filter the user has. A user with the mask action
(`AddColumnMask` unless the table or column sets another) gets `view_expression` instead of the
column's value.

To try it, grant `filter_only_high` on the tasks table to the `viewer` role in the
[policy editor](https://app.permit.io/policy-editor). `alice` then sees only tasks that are not
to-do **and** have high priority, because Trino combines the two filters with `AND`. Run
`docker compose run --rm setup` to go back.

The PDP reads the file only on startup: after you edit it, run `docker compose restart pdp`.

## Create the resources with the Permit CLI

`setup` creates the same resources that `permit env apply trino` creates from this cluster
(`trino_sys`, `trino_catalog_postgresql`, `trino_schema_postgresql_public` and one
`trino_table_postgresql_public_<table>` per table), plus the filter and mask actions. To create them
with the [Permit CLI](https://docs.permit.io/how-to/permit-cli) instead, as the integration guide
does:

1. Turn Trino's authorization off while the CLI reads the schema. Reading the catalogs, schemas and
   `information_schema` needs permissions that no role here has:

   ```bash
   docker compose -f docker-compose.yml -f compose.allow-all.yml up -d trino
   ```

2. Sign in and create the resources:

   ```bash
   permit login
   permit env apply trino --url http://localhost:8080 --user admin
   ```

3. Turn authorization back on:

   ```bash
   docker compose up -d trino
   ```

4. Run `docker compose run --rm setup` to add the filter and mask actions to the table resources
   and grant the roles their permissions.

## Run it in dev mode

Run the databases and Trino with Compose and the app with pnpm (Node 24, pnpm 12):

```bash
cp .env.example .env    # then set PERMIT_API_KEY
docker compose up -d postgres pdp trino
pnpm install
pnpm demo:setup         # the same as the setup service
pnpm dev                # http://localhost:3000
```

The app reads `TRINO_SERVER` (default `http://localhost:8080`), and `PERMIT_API_KEY` and
`PERMIT_API_URL` to list the users in Permit. It never calls `permit.check()` itself: every
authorization decision is Trino's request to the PDP.

## Where the code is

| Path                                                                             | What                                                                                            |
| -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| [src/lib/trino.ts](src/lib/trino.ts)                                             | A minimal client for Trino's REST protocol, which sets `X-Trino-User`                           |
| [src/lib/projects.ts](src/lib/projects.ts), [src/lib/tasks.ts](src/lib/tasks.ts) | The SQL each API route sends to Trino                                                           |
| [src/lib/http.ts](src/lib/http.ts)                                               | Input checks; Trino's `PERMISSION_DENIED`, and its refusal to write to a masked table, as a 403 |
| [src/app/api](src/app/api)                                                       | `/api/projects`, `/api/tasks` (`x-user` header), `/api/users`                                   |
| [src/setup/policy.ts](src/setup/policy.ts)                                       | The resources, roles and users setup writes to Permit                                           |
| [trino](trino)                                                                   | Trino's access control, log and catalog configuration                                           |

Trino's PostgreSQL connector writes every column of an `INSERT` and only runs an `UPDATE` whose
assignments are constants. So the app picks the next id itself and sends timestamps as literals.

## Checks

```bash
pnpm install --frozen-lockfile
pnpm audit --audit-level=low
pnpm lint     # oxlint, oxfmt, tsc
pnpm test     # vitest: the API routes against a fake Trino, setup against a fake Permit API
```

## Tests

[e2e/smoke.spec.ts](e2e/smoke.spec.ts) is a Playwright smoke test of the dashboard. For each user
it checks the rows, the masked descriptions and the writes Trino allows or refuses, and fails on any
console error or unexpected error response. CI runs it on every pull request without a Permit
account: [e2e/compose.ci.yml](e2e/compose.ci.yml) replaces the PDP with a small mock
([e2e/mock-pdp](e2e/mock-pdp)) that answers from the decisions `setup` and `trino-authz.yaml` give
each user, and leaves `setup` out. To run it the same way:

```bash
pnpm install
pnpm exec playwright install chromium
PERMIT_API_KEY=ci-placeholder docker compose -f docker-compose.yml -f e2e/compose.ci.yml up -d --build --wait
pnpm test:e2e
docker compose -f docker-compose.yml -f e2e/compose.ci.yml down -v
```

The test writes to the database, so start from a new volume (`down -v`) before each run. Set
`APP_URL` if the app is not on <http://127.0.0.1:3000>.

## Screenshots

`admin` sees every project and task, as in the picture at the top.

`alice` sees active projects and tasks that are not to-do, with masked descriptions:

![Alice Viewer sees two active projects and no to-do tasks, with descriptions cut to 10 characters](screenshots/viewer-filtered-and-masked.png)

`alice` may not update a project; the form shows Trino's reason:

![The Edit project form for Alice Viewer shows Access Denied: Cannot update columns of postgresql.public.projects](screenshots/viewer-update-denied.png)

Trino refuses an `INSERT` or `DELETE` on a table that masks a column for the user, so `alice`
may not create a task either:

![The New task form for Alice Viewer shows that Trino refuses an insert into a table with column masks](screenshots/viewer-create-denied.png)

`dave` has no role, so Trino refuses his queries:

![Dave No Role gets Access Denied: Cannot execute query on both the projects and the tasks table](screenshots/no-role-denied.png)

## License

Apache 2.0. See [LICENSE](LICENSE).
