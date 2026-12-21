# To-do list with Auth0 and Permit.io

A Next.js to-do list where [Auth0](https://auth0.com) signs users in and
[Permit.io](https://www.permit.io) decides what each user may do with the tasks. It is the demo app
of the Permit docs pages
[Auth0 Demo Application](https://docs.permit.io/authentication/auth0/auth0-demo-app) and
[Auth0 and Permit Integration](https://docs.permit.io/authentication/auth0/permit-integration).

[![The task list of a user with the admin role, signed in with Auth0: five tasks, each with a checkbox and a delete button, a field to add a task, and the signed-in user's name with a Log out button](screenshots/admin-tasks.png)](screenshots/admin-tasks.png)

- Auth0 answers who the user is: the app reads the Auth0 session, and the task API answers 401
  without one.
- Permit answers what the user can do: the task API calls `permit.check()` with the Auth0 user ID as
  the user key, the lowercase HTTP method as the action and `task` as the resource, and answers 403
  when Permit denies it.
- After the first login, the app syncs the user to Permit and assigns the roles from the user's
  Auth0 token.

Stack: Next.js 16 (Pages Router), React 19, MUI 9, `@auth0/nextjs-auth0` 4, `permitio` 3.1, a local
PDP (`permitio/pdp-v2`) in Docker Compose.

## The policy

`pnpm run setup` (or the Compose `setup` service) writes this policy to your Permit environment. It
is safe to run again: it updates what exists.

The `task` resource has one action per HTTP method of `/api/tasks`: the list sends `GET` to load the
tasks, `POST` to add one, `PUT` to save an edited task, `PATCH` to tick its checkbox and `DELETE` to
remove it.

| Role      | `get`   | `post`  | `put`   | `patch` | `delete` |
| --------- | ------- | ------- | ------- | ------- | -------- |
| `admin`   | Allowed | Allowed | Allowed | Allowed | Allowed  |
| `manager` | Allowed | Allowed | Allowed | Allowed | Denied   |
| `viewer`  | Allowed | Denied  | Denied  | Denied  | Denied   |

Role keys are lowercase and case-sensitive: they must match the role names in Auth0.

## Set up Auth0

1. In the [Auth0 dashboard](https://manage.auth0.com/), create a **Regular Web Application**. In
   its **Settings**, set:
   - **Allowed Callback URLs**: `http://localhost:3000/auth/callback`
   - **Allowed Logout URLs**: `http://localhost:3000`
2. Under **User Management** > **Roles**, create the roles `admin`, `manager` and `viewer`.
3. Add the roles to the user's ID token. Auth0 leaves them out by default. Under **Actions** >
   **Triggers** > **post-login**, add an Action built from scratch with this code, deploy it and
   drag it into the flow:

   ```js
   exports.onExecutePostLogin = async (event, api) => {
     const namespace = 'my_app_name';
     if (event.authorization) {
       api.idToken.setCustomClaim(`${namespace}/roles`, event.authorization.roles);
       api.accessToken.setCustomClaim(`${namespace}/roles`, event.authorization.roles);
     }
   };
   ```

   Add the Action before the first sign-in. The app assigns roles only on a user's first login, so a
   user who signs in while the claim is missing lands in Permit with no role, and every task
   request answers 403 until you assign a role in Permit's **Directory**.

## Run it with Docker Compose

You need Docker, a [Permit.io account](https://app.permit.io/) and the Auth0 application above.

```sh
cp .env.example .env
```

Fill in `.env`:

- `PERMIT_API_KEY`: on Permit's [Projects page](https://app.permit.io/projects), open the
  environment's menu and choose **Copy API Key**. Use an environment made for this example.
- `AUTH0_DOMAIN`, `AUTH0_CLIENT_ID`, `AUTH0_CLIENT_SECRET`: from the Auth0 application's
  **Settings**. The domain has no `https://` in front.
- `AUTH0_SECRET`: a random value that encrypts the session cookie, from `openssl rand -hex 32`.

Then:

```sh
docker compose up --build
```

Compose starts the PDP, runs `setup` (the policy), then starts the app on
[http://localhost:3000](http://localhost:3000). `APP_PORT` and `PDP_PORT` in `.env` change the host
ports; if you change `APP_PORT`, change the Auth0 callback and logout URLs to match. Stop it with
`docker compose down`.

## Run it in dev mode

You need Node.js 24 and pnpm (`corepack enable` gives you the version in `package.json`).

```sh
cp .env.example .env    # and fill it in as above
pnpm install
pnpm run setup          # writes the policy
docker compose up -d pdp
pnpm dev
```

The app reads `.env` and asks the PDP at `http://localhost:7766` (`PERMIT_PDP_URL` to change it).
Without a local PDP, set `PERMIT_PDP_URL=https://cloudpdp.api.permit.io` to use Permit's cloud PDP,
which answers RBAC checks like this example's.

## Try it

1. In Auth0, create a user and assign the `manager` role.
2. Open [http://localhost:3000](http://localhost:3000), click **Log in** and sign in with that
   user. Auth0 sends the user to `/postLogin`, which syncs the user to Permit, then to the task
   list.
3. In the Permit dashboard, open **Directory**. The user is there with the Auth0 user ID
   (`auth0|...`) as its key and the `manager` role in the `default` tenant.
4. Add a task. It appears in the list.
5. Delete a task. `DELETE /api/tasks` answers 403 with `{ "message": "forbidden" }`, the page shows
   `forbidden` in a red alert, and the task stays.
6. In **Directory**, assign the `admin` role to the user and delete the task again. It disappears;
   there is no need to sign in again.

If step 3 shows the user with no role, the roles claim was missing at the first login: add the
Auth0 Action, then assign the role in **Directory**.

## How it works

- `lib/auth0.ts`: the Auth0 client. It sends users to `/postLogin` after login, and keeps the
  `my_app_name/roles` claim in the session (by default the SDK keeps only the standard profile
  claims). `/auth/profile` answers 204 rather than 401 when no one is signed in, so the
  signed-out page logs no failed request in the browser console.
- `proxy.ts`: mounts Auth0's routes: `/auth/login`, `/auth/callback`, `/auth/logout` and
  `/auth/profile`.
- `pages/index.tsx`: the task list. `useUser()` tells it whether someone is signed in; each button
  calls `/api/tasks` with the matching HTTP method.
- `pages/api/tasks.ts`: reads the Auth0 session with `auth0.getSession(req)` (401 without one), then
  calls `permit.check(session.user.sub, method.toLowerCase(), 'task')` (403 on a deny, 502 when the
  PDP can't be reached) before it touches the task list.
- `pages/postLogin/index.tsx`: runs `syncUserToPermit` from `lib/sync.ts`. A user who already
  exists in Permit is left alone; a new one is created with `permit.api.users.sync()`, then each
  role in the claim is assigned with `permit.api.users.assignRole()` in the `default` tenant.
- `scripts/setup.ts`: writes the policy above with `permit.api.resources` and `permit.api.roles`.
- `auth0/post-login-action.cjs`: the blog post's Auth0 Action, an alternative to `/postLogin` (see
  [Following the blog post](#following-the-blog-post)).

The login sync runs only on a user's first login, so role changes you make later in Permit stay.
Role changes made later in Auth0 don't reach Permit; choose one system to own roles after the first
login.

Tasks live in the server's memory: they start again from three sample tasks on each restart.

## Following the blog post

The Permit blog post
[Add RBAC authorization to Auth0](https://www.permit.io/blog/add-rbac-authorization-to-auth0)
builds this app step by step. Its starting point, the to-do list with Auth0 login and no Permit,
is commit
[`b27cae1`](https://github.com/permitio/permit-next-todo-starter/tree/b27cae1) of the original
repo, permitio/permit-next-todo-starter. This folder is where the post ends, with these
differences:

- **Syncing users.** The post syncs each user from an Auth0 post-login Action. That Action is in
  [`auth0/post-login-action.cjs`](auth0/post-login-action.cjs), updated for the current `permitio`
  SDK. Paste it into an Action as its header comment says. The app's own `/postLogin` page does
  the same sync, so you can use either one or both.
- **User key.** The post keys Permit users by email. This app and the Action use the Auth0 user
  ID (`auth0|...`), which stays the same when a user changes their email.
- **Roles.** The post's table uses `admin`, `editor` (`get`, `post`) and `moderator` (`get`,
  `put`). `pnpm run setup` writes `admin`, `manager` and `viewer` (see [The policy](#the-policy)).
  To follow the post's table, add its roles in Permit and in Auth0 with the same lowercase keys.
- **Settings.** `@auth0/nextjs-auth0` 4 reads `AUTH0_DOMAIN` instead of the post's
  `AUTH0_ISSUER_BASE_URL`, and `APP_BASE_URL` (optional; Compose sets it) instead of
  `AUTH0_BASE_URL`. The app reads the Permit key from `PERMIT_API_KEY` rather than
  `PERMIT_SDK_TOKEN`. `.env.example` lists the values to fill in.
- **PDP.** The post uses Permit's cloud PDP. The app asks a local PDP (see
  [Run it in dev mode](#run-it-in-dev-mode)). The cloud PDP answers this example's checks too.

## Checks

```sh
pnpm install --frozen-lockfile
pnpm audit --audit-level=low
pnpm lint      # oxlint, oxfmt, strict tsc
pnpm test      # vitest
```

The tests call the API route, the post-login page and the setup script with the Permit SDK replaced
by a fake (`test/permit-fake.ts`), and sign in with a session cookie made by Auth0's own testing
helper (`@auth0/nextjs-auth0/testing`), so they need no Auth0 tenant and no Permit account. The
Auth0 Action's test runs the real SDK against a local server that stands in for Permit's API.

## Tests

`e2e/tasks.spec.ts` is a Playwright test of the task list in Chromium, and runs in CI on every pull
request. It signs in an `admin`, a `manager` and a `viewer` with session cookies, uses every task
control, and checks that the allowed actions change the list while the denied ones show
`forbidden`, change nothing on the server and log no browser errors other than their 403. The PDP
is `e2e/mock-pdp.ts`, which answers `permit.check()` from the roles in `scripts/policy.ts`, so it
needs no Auth0 tenant and no Permit account:

```sh
pnpm exec playwright install --only-shell chromium   # once
pnpm build
pnpm test:e2e
```

It starts the built app on port 3100 and the mock PDP on 7100 (`E2E_APP_PORT`, `E2E_PDP_PORT` to
change them). On a failure, `test-results/` holds a screenshot and a trace of the failed test.

## Screenshots

Taken against a local Permit environment and PDP, with one user per role and sample tasks. The
users signed in with session cookies made by `@auth0/nextjs-auth0/testing`, as the tests do, and
went through `/postLogin`, which created them in Permit with their role.

Signed out:

![The signed-out page](screenshots/signed-out.png)

An `admin` editing a task. Admins may use every action:

![An admin editing a task](screenshots/admin-edit-task.png)

An `admin`'s task list:

![The admin's task list](screenshots/admin-tasks.png)

A `manager` may add, edit and tick tasks:

![The manager's task list](screenshots/manager-tasks.png)

but not delete them. Permit denies `delete`, the API answers 403 and the task stays:

![A manager's delete denied](screenshots/manager-delete-forbidden.png)

A `viewer` sees the list:

![The viewer's task list](screenshots/viewer-tasks.png)

and every change is denied, such as adding a task:

![A viewer's new task denied](screenshots/viewer-add-forbidden.png)

or deleting one:

![A viewer's delete denied](screenshots/viewer-delete-forbidden.png)
