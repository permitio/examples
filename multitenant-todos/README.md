# Multitenant to-do lists with Auth0 and Permit.io

Shared to-do lists where every list is a [Permit.io](https://www.permit.io) tenant. The user who
creates a list is its `admin`; an admin shares the list with other users as `viewer` or `admin`.
A role holds only in its own list's tenant, so an admin of one list who is a viewer of another may
change the first and only read the second. [Auth0](https://auth0.com) signs users in.

It is the example app of the blog post
[How to Implement Multitenancy in Cloud Computing](https://www.permit.io/blog/multitenancy-in-cloud).

[![Bob, a viewer of Alice's "Team launch" list, sees its four tasks. Adding a task failed: "Forbidden: Permit denied task:create on this list"](screenshots/viewer-add-denied.png)](screenshots/viewer-add-denied.png)

## What's in it

| Path                    | What it does                                                                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `src/routes/boards.ts`  | The lists. Creating one creates its tenant and makes the creator `admin` in it; renaming, deleting and sharing ask Permit first.      |
| `src/routes/tasks.ts`   | The tasks of a list. Every route asks Permit for `task:<action>` in the list's tenant before it reads the database.                   |
| `src/authentication.ts` | Checks the Auth0 access token, and on a user's first request adds the user to Permit and creates the user's first list.               |
| `src/auth.ts`           | Verifies Auth0 access tokens against the tenant's JWKS (issuer, audience, RS256) and reads the profile from Auth0's `/userinfo`.      |
| `src/policy.ts`         | The policy: the `board` and `task` resources and the `admin` and `viewer` roles. `src/setup.ts` writes it to your Permit environment. |
| `src/store.ts`          | The users, lists and tasks, in SQLite (`node:sqlite`).                                                                                |
| `client/`               | The React app (Vite, MUI and Auth0's React SDK).                                                                                      |
| `docker-compose.yml`    | The PDP (`permitio/pdp-v2`), a one-shot `setup` service that writes the policy, and the app.                                          |
| `test/`, `e2e/`         | The unit tests, and the browser test with its stand-ins for Auth0 and Permit (see [Tests](#tests)).                                   |

## The policy

Setup creates these in your Permit environment. It changes nothing else, and running it again is
safe.

| Role     | `board`                     | `task`                       |
| -------- | --------------------------- | ---------------------------- |
| `admin`  | read, update, delete, share | read, create, update, delete |
| `viewer` | read                        | read                         |

The tenants are made by the app, not by setup: each list's tenant has the list's ID as its key and
the list's name as its name.

## How it works

1. **Sign-in.** The browser signs in with Auth0 and calls the API with an Auth0 access token. The
   server checks the token's signature against the Auth0 tenant's keys, its issuer and its audience.
2. **First request.** The server reads the user's name and email from Auth0, syncs the user to
   Permit with the Auth0 user ID as the key, creates a list called "My First Todo List", creates
   its tenant and assigns the user `admin` in it.
3. **The lists a user sees.** `GET /api/v1/boards` asks Permit for the user's permissions in every
   tenant (`getUserPermissions`) and answers the lists whose tenant grants `board:read`, with the
   user's role in each.
4. **Every other route** asks Permit one question with the list's ID as the tenant, for example
   ([`src/routes/boards.ts`](src/routes/boards.ts#L74)):

   ```ts
   permit.check(activeUser(req).key, 'update', { type: 'board', tenant: boardId });
   ```

   A denied check answers 403 before the database is read, so a user can't tell a list they may
   not see from one that doesn't exist.

5. **Sharing.** An admin shares a list by email. The server looks the address up among users who
   have signed in at least once and whose Auth0 email is verified, and assigns them the role in the
   list's tenant.

The Permit SDK sends its writes through the PDP (`proxyFactsViaPdp`), so a role assigned in one
request holds in the next one.

[![The Permit console's Directory, filtered to the Team launch tenant: Bob is a viewer and Alice an admin](screenshots/console-tenant-users.png)](screenshots/console-tenant-users.png)

## Requirements

- Docker with Compose. For dev mode, also Node 24 (see `.nvmrc`).
- A Permit.io environment made for this example, and its API key. See
  [Get your API key](https://docs.permit.io/overview/get-api-key). The app creates a tenant for
  every list, so don't use an environment that other apps use.
- An Auth0 tenant.

## Set up Auth0

1. In the [Auth0 dashboard](https://manage.auth0.com/), under **Applications** > **APIs**, create
   an API. Its **Identifier** (for example `https://multitenant-todos.example.com`) is
   `AUTH0_AUDIENCE`. Keep the RS256 signing algorithm.
2. Under **Applications** > **Applications**, create a **Single Page Application**. Its **Client
   ID** is `AUTH0_CLIENT_ID`, and the tenant's **Domain** (such as `your-tenant.us.auth0.com`) is
   `AUTH0_DOMAIN`. In its **Settings**, set **Allowed Callback URLs**, **Allowed Logout URLs** and
   **Allowed Web Origins** to `http://localhost:3000`.
3. Sharing finds users by verified email. Users of a database connection must verify their address
   first (Auth0 sends the email on sign-up); most social connections, such as Google, give verified
   addresses.

None of these values is a secret: the browser receives all three from `GET /api/config`.

## Run it with Docker Compose

1. Copy `.env.example` to `.env`, and set `PERMIT_API_KEY` and the three `AUTH0_` values.
2. Start it: `docker compose up --build`. Compose starts the PDP, runs `setup` once (it writes the
   policy, then exits), and starts the app once setup has finished and the PDP is healthy.
3. Open http://localhost:3000 and log in.

`APP_PORT` and `PDP_PORT` in `.env` change the host ports; change the URLs in the Auth0
application with `APP_PORT`. The lists are kept in the `todos-data` volume; `docker compose down -v`
deletes them, but not their tenants in Permit.

## Run it in dev mode

1. Install: `corepack enable && pnpm install --frozen-lockfile`
2. Copy `.env.example` to `.env` and fill it in as above.
3. Start the PDP: `docker compose up -d pdp`
4. Write the policy: `pnpm setup-policy`
5. Build the page and start the server: `pnpm build && pnpm dev`, then open http://localhost:3000.

## Try it

1. Log in as one user and rename "My First Todo List", for example to "Team launch". Add a few
   tasks.
2. In a private window, log in as a second user, so that the app knows them.
3. As the first user, open the list's menu (**...**), choose **Share list**, and share it with the
   second user's email as **Viewer**.
4. As the second user, pick "Team launch" from **List**. The `viewer` chip shows the role. The
   tasks show, but adding, ticking or deleting one fails with Permit's denial.
5. In the Permit console, open **Directory** and pick the list's tenant: the first user is `admin`
   and the second `viewer`. Give the second user `admin` there as well, and the second user may
   change the list.

## Screenshots

Taken against a local Permit backend, with the browser test's Auth0 stand-in. Click an image for the
full-size file.

| Signed out                                                                                           | An admin's list                                                                                                                      |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| [![The welcome card with the Log in button](screenshots/signed-out.png)](screenshots/signed-out.png) | [![Alice's Team launch list with the admin chip, four tasks and two done](screenshots/admin-tasks.png)](screenshots/admin-tasks.png) |

| Sharing a list                                                                                                             | The policy setup wrote, in the Permit console                                                                                                   |
| -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| [![The share dialog with bob@example.com and the Viewer role](screenshots/share-dialog.png)](screenshots/share-dialog.png) | [![The Policy Editor: admin has every board and task action, viewer only read](screenshots/console-policy.png)](screenshots/console-policy.png) |

## Checks

Lint (oxlint, oxfmt, strict TypeScript) and test:

```
pnpm lint
pnpm test
```

`pnpm fix` applies the fixes both tools can make. The unit tests call every route with the Permit
SDK replaced by an in-memory model of tenants and role assignments, and a fake Auth0. They cover
tenant isolation (a role in one list grants nothing in another), viewers, sharing, a task ID from
another list, invalid input, onboarding, and Permit or Auth0 failing. `test/auth.test.ts` checks
token verification against real keys: wrong key, audience, issuer, expired.

## Tests

The browser test (`e2e/smoke.spec.ts`, Playwright and Chromium) logs in through Auth0's React SDK.
Bob logs in once; Alice renames her list, adds and ticks tasks, and shares the list with Bob as a
viewer; Bob sees it with the `viewer` chip, and his add and delete are denied.

It needs no Auth0 or Permit account. `e2e/mock-auth0.ts` is a stand-in for an Auth0 tenant (the
authorize page, PKCE code exchange, signed tokens, JWKS, `/userinfo` and logout) that only the test
uses. `e2e/mock-permit.ts` stands in for the PDP and the Permit API, deciding from the same
in-memory model as the unit tests.

```
pnpm exec playwright install chromium
pnpm build
pnpm test:e2e
```

To run it against a real PDP and Permit environment instead, start the PDP, run `pnpm setup-policy`
and set `PERMIT_API_KEY`, `PERMIT_API_URL` and `PERMIT_PDP_URL` when you run `pnpm test:e2e`. On a
failure, `playwright-report/` and `test-results/` hold the screenshots and traces.

CI runs the checks above, a dependency audit, the Docker build and the browser test on every push
and pull request that changes this folder (`.github/workflows/multitenant-todos.yaml`).

## Changes from the original

This folder started from the `src/api-with-permit` and `src/client` apps of
[permitio/permit-demo-todos-nodejs](https://github.com/permitio/permit-demo-todos-nodejs) at
[commit 8fc58cf](https://github.com/permitio/permit-demo-todos-nodejs/tree/8fc58cf62e8c9afe43891ea65f666e71c0875ff7),
the version the post links to. The idea (one tenant per list, a role per tenant) is the same. The
code was rewritten for current libraries: Node 24, Express 5, React 19, MUI 9, Vite, Auth0's React
SDK 2 and Permit's Node SDK 2, with SQLite in place of the in-memory store. Other changes:

- **A task belongs to its list.** Updating a task by ID changed it in any list, so a user could
  change another tenant's task through a list where they are admin. Updates and deletes now match
  both the list and the task.
- **Permit decides before the database is read.** A missing list answered 404 and a forbidden one
  403, which told users which list IDs exist. Both now answer 403.
- **Sharing works.** The Share button opened a page that wasn't there. It now assigns a role in the
  list's tenant to a user with that verified email.
- **No wait after writes.** The server slept two seconds after each Permit write for the PDP to
  catch up; the SDK now writes through the PDP.
- **Your own Auth0 tenant.** The app no longer defaults to an Auth0 tenant of Permit's; it reads
  yours from `.env`. Access tokens stay in Auth0's in-memory cache instead of `localStorage`.
- **Removed:** the copy of the API without Permit (`src/api`), the Pexels background, whose API key
  was in the code, the open CORS policy, the error pages with stack traces, and the
  client's calls to user routes that the server didn't have.
- **New:** Docker Compose with the PDP and setup, the policy setup, the unit and browser tests.

## Credits

[Asaf Cohen](https://github.com/asafc) wrote the original app, under the MIT license kept in
[LICENSE](LICENSE).
