# RBAC in Supabase with Permit.io

A to-do app, TODO ORG, where [Supabase](https://supabase.com) signs users in and stores the to-dos,
and [Permit.io](https://www.permit.io) decides who may create, edit and delete them by role. It is
the app of the Permit blog post
[How to Implement RBAC (Role-Based Access Control) in Supabase](https://www.permit.io/blog/how-to-implement-rbac-in-supabase).

[![TODO ORG signed in as an Admin: Permit allows create, update and delete, and four to-dos, one of them done](screenshots/todos-admin.png)](screenshots/todos-admin.png)

- Supabase Auth answers who the user is: email and password sign-up, and a JWT on every request.
- Permit answers what the user may do with to-dos. Three Supabase Edge Functions call Permit for the
  signed-in user, read from the JWT:
  - `createUser` adds a new user to Permit with the `Employee` role in `todo-tenant`.
  - `check-permission` asks the PDP whether the user may `create`, `read`, `update` or `delete`
    to-dos. The app shows the answers under the header.
  - `todos` creates, updates or deletes a to-do once the PDP allows it, and answers 403 when it
    doesn't.
- Postgres row-level security lets anyone read the `TODOS` table and nobody write it with the anon
  key or a user's token, so a user who skips the app and calls the Supabase API directly cannot get
  around Permit.

Stack: React 19, Vite 8, React Router 8, `@supabase/supabase-js` 2, `permitio` 3.1, local Supabase
(Supabase CLI), Edge Functions on Deno, and a local PDP (`permitio/pdp-v2`) in Docker Compose.
Nothing runs in Supabase's cloud.

## The policy

`pnpm run setup` (or the Compose `setup` service) writes this policy to your Permit environment. It
is safe to run again: it updates what exists.

- The `todo` resource has the actions `create`, `read`, `update` and `delete`.
- `Admin` may do all four. `Employee` may `read` and `update` (edit a to-do and mark it as done).
- `todo-tenant` is the tenant every user and role assignment lives in.

| Role     | `create` | `read`  | `update` | `delete` |
| -------- | -------- | ------- | -------- | -------- |
| Admin    | Allowed  | Allowed | Allowed  | Allowed  |
| Employee | Denied   | Allowed | Allowed  | Denied   |

Reading the list needs no sign-in: the app reads the table directly, as in the post.

![The supabase-rbac policy in the Permit console: Admin has create, delete, read and update on todo; Employee has read and update](screenshots/permit-policy-editor.png)

## Run it with Docker Compose

You need Docker, the [Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started)
(tested with 3.6.0) and a [Permit.io account](https://app.permit.io/).

```sh
cp .env.example .env
```

Set `PERMIT_API_KEY` in `.env`: on Permit's [Projects page](https://app.permit.io/projects), open the
environment's menu and choose **Copy API Key**. Use an environment made for this example.

Start local Supabase with the `.env` values exported, so the Edge Functions get them:

```sh
set -a; . ./.env; set +a
supabase start
```

It starts Postgres, Auth, the API gateway and the Edge Functions in Docker on ports 54330 to 54332
(not Supabase's defaults, so it can run next to another local Supabase project), applies
`supabase/migrations/`, and prints the local keys. Copy `ANON_KEY` from `supabase status` into
`VITE_SUPABASE_KEY` in `.env`. It is the local stack's well-known demo key, not a secret of a cloud
project. Then:

```sh
docker compose up --build
```

Compose starts the PDP, runs `setup` (the policy), then serves the app on
[http://localhost:5173](http://localhost:5173). `APP_PORT` and `PDP_PORT` in `.env` change the host
ports; if you change `PDP_PORT`, change `PERMIT_PDP_URL` to match and restart Supabase. Stop it all
with `docker compose down` and `supabase stop`.

## Run it in dev mode

You need Node.js 24 and pnpm (`corepack enable` gives you the version in `package.json`).

```sh
cp .env.example .env    # and fill it in as above
pnpm install
pnpm run setup          # writes the policy
set -a; . ./.env; set +a
supabase start
docker compose up -d pdp
pnpm dev
```

`supabase start` serves the Edge Functions from `supabase/functions/` and reloads them when an
`index.ts` changes. After you edit a file in `supabase/functions/_shared/`, run `supabase stop` and
`supabase start` again: the reload doesn't pick those up.

## Try it

1. Open [http://localhost:5173](http://localhost:5173), click **sign in**, and sign up as
   `admin@example.com`. Local Supabase confirms emails right away. `createUser` adds you to
   Permit as an `Employee`, so the bar under the header shows `✗ create ✓ update ✗ delete`.
2. Type a to-do and click **+**. Permit denies `create`, and the app says so.
3. In the Permit dashboard, open **Directory**, pick `todo-tenant`, and on `admin@example.com`
   replace the `Employee` role with `Admin`. Reload the app: create, update and delete are allowed.
   Add a few to-dos.
4. Log out, sign up as `employee@example.com`, and mark a to-do as done or edit it: Permit allows
   `update`. Click **Delete**: Permit denies it.
5. In the Permit dashboard, open **Policy** and untick `update` for `Employee`. Within a few seconds
   the employee can no longer edit or mark to-dos as done. **Audit Log** lists every decision.

## Screenshots

Taken against local Supabase, a local Permit environment and PDP.

Signing up. The app then calls `createUser`, which adds the user to Permit as an `Employee`:

![The sign-up form with an email and a password](screenshots/sign-up.png)

The employee tries to create a to-do. Permit denies `create`:

![Signed in as employee@example.com, the bar shows create and delete denied and update allowed, and the message: Permit denied: employee@example.com may not create to-dos](screenshots/create-denied.png)

The employee marks a to-do as done and edits another. Permit allows `update`:

![Write the release notes is marked done and Plan the next sprint is renamed Plan the next sprint with the team, with no error](screenshots/update-allowed.png)

The employee clicks Delete. Permit denies `delete`, and the to-do stays:

![The message: Permit denied: employee@example.com may not delete to-dos, with all four to-dos still listed](screenshots/delete-denied.png)

The users in Permit's directory, keyed by their Supabase user IDs, after the admin was promoted:

![The Permit directory for todo-tenant: admin@example.com with the Admin role and employee@example.com with the Employee role](screenshots/permit-directory.png)

## How it works

- `supabase/migrations/20240514000000_todos.sql`: the `TODOS` table of the post (`id`,
  `created_at`, `todo`, `isdone`) and its row-level security: anyone may read it, and no write
  privilege or policy exists for `anon` or `authenticated`.
- `supabase/functions/_shared/handlers.ts`: what the three Edge Functions do, as plain functions
  over the caller, the Permit SDK and the table, so the tests can run them without Deno. A function
  never takes a user ID from the URL or the body: the caller is the user of the JWT.
- `supabase/functions/_shared/deps.ts`: the Deno side. It reads the JWT's user with
  `supabase.auth.getUser()`, builds the Permit client from `PERMIT_API_KEY`, `PERMIT_API_URL` and
  `PERMIT_PDP_URL`, writes the table with the service role key (only after the PDP allowed the
  write), and answers with CORS headers.
- `supabase/functions/{createUser,check-permission,todos}/index.ts`: the entry points. The gateway
  rejects a call without a valid Supabase JWT before it reaches them.
- `src/lib/functions.ts`: calls the functions with `supabase.functions.invoke()`, which sends the
  signed-in user's token.
- `src/auth/auth.tsx`: sign-up and sign-in. After a sign-up it calls `createUser`, which waits until
  the PDP has the new `Employee` role so the first checks already see it.
- `src/todo/todo.tsx`: the list, the permission bar (`check-permission`), and create, edit, done and
  delete (`todos`), with Permit's denials shown as a message.
- `scripts/policy.ts` and `scripts/setup.ts`: the policy above, written with `permit.api`.

## Checks

```sh
pnpm install --frozen-lockfile
pnpm audit --audit-level=low
pnpm lint      # oxlint, oxfmt, strict tsc
pnpm test      # vitest
```

The tests run the Edge Function handlers, the policy script and the app's function client with
Permit and Supabase replaced by fakes, so they need no Supabase and no Permit account. `deno check`
type-checks the Edge Functions' Deno entry points in CI.

## Tests

`e2e/todos.spec.ts` is a Playwright test in Chromium, and runs in CI on every pull request against
local Supabase (the Supabase CLI) with its real Auth, database and Edge Functions. The Edge
Functions' Permit is `e2e/mock-permit.ts`, which serves the Permit API and PDP calls they make and
answers checks from the roles in `scripts/policy.ts`, so it needs no Permit account. The test signs
up a user, checks that Permit denies them `create` as an `Employee`, promotes them to `Admin` (the
console step) and creates to-dos, then signs up a second user and checks that they may edit and mark
as done but not delete, that they cannot write the table through Supabase's REST API, and that no
page logs a browser error.

```sh
pnpm exec playwright install --only-shell chromium   # once
PERMIT_API_KEY=e2e-api-key \
PERMIT_API_URL=http://host.docker.internal:7798 \
PERMIT_PDP_URL=http://host.docker.internal:7798 supabase start
eval "$(supabase status -o env | grep -E '^(API_URL|ANON_KEY)=')"
export VITE_SUPABASE_URL="$API_URL" VITE_SUPABASE_KEY="$ANON_KEY"
pnpm build
pnpm test:e2e
```

It serves the built app on port 5199 and the mock Permit on 7798 (`E2E_APP_PORT`, `E2E_PERMIT_PORT`
to change them; the second must match the URLs given to `supabase start`). On a failure,
`test-results/` holds a screenshot and a trace of the failed test.

## Changes from the blog post

The post builds the app step by step from a starter; this folder is the finished app, brought up to
date and fixed:

- Every change to a to-do goes through the `todos` Edge Function, which asks Permit and then writes
  with the service role. In the post, the browser writes the table itself after a check, with
  row-level security turned off, so anyone with the anon key could create, edit or delete to-dos
  without asking Permit. The table now has row-level security that allows reads only.
- The Edge Functions act for the user of the JWT. In the post, `check-permission` takes the user ID
  from the URL and `createUser` takes it from the body, so anyone could check as, or register,
  anyone, and the app sent the anon key rather than the user's token.
- `createUser` gives `Employee` only to a user Permit doesn't have yet. In the post, calling it again
  gives the role back to a user an admin had taken it from.
- The app keeps the Supabase session with supabase-js, which refreshes the token. In the post, it
  copies the access token into `localStorage` and decodes it with `jwt-decode`, so the session broke
  when the token expired after an hour.
- The policy (roles, resource, tenant) is written by `scripts/setup.ts` rather than clicked in the
  console, the PDP runs locally in Docker Compose rather than at `cloudpdp.api.permit.io`, and
  Supabase runs locally with the Supabase CLI, with the schema in a migration rather than SQL pasted
  into the dashboard.
- The `profiles` table and its trigger are gone: the finished app never reads them, and their "Public
  profiles are viewable by everyone" policy let anyone list every user's email.
- The original repo's Express server (`backend/`) and `syncUsers.js` are gone: the post replaced
  them with Edge Functions, and both referred to `PERMIT_PROJECT_ID` and `PERMIT_ENV_ID`, which they
  never defined.
- The app is TypeScript, on React 19, Vite 8 and React Router 8 (the post: JavaScript, React 18,
  Vite 5, React Router 6), and the forms are real forms with labels and buttons.

## Origin and credits

This example comes from
[permitio/permit-supabase-example](https://github.com/permitio/permit-supabase-example), written by
[Gabriel Manor](https://github.com/gemanor) and released under the Apache License 2.0 (see
[LICENSE](LICENSE)). The post's starting point is commit `577a25f` of that repo's `main` branch, the
starter with the app's code commented out; the original repo never held the finished app, which this
folder is. The blog post is by Arindam Majumder.
