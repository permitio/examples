# To-do list with role-based access and Cypress tests

A Next.js to-do list where you pick a user and [Permit.io](https://www.permit.io) decides, by that
user's role, which task actions the API allows. A Cypress suite checks every role's permissions in
the browser. It is the finished app of two Permit blog posts:

- [How to Add RBAC in Next.js](https://www.permit.io/blog/how-to-add-rbac-in-nextjs): model the
  roles in Permit and check them in the task API.
- [Testing App Permissions with Cypress](https://www.permit.io/blog/testing-app-permissions-with-cypress):
  test each role's permissions end to end.

[![The task list as Donkey Editor, whose role may not delete: a red alert says forbidden above the user picker and four tasks](screenshots/editor-delete-forbidden.png)](screenshots/editor-delete-forbidden.png)

- The page has a **Choose User** picker filled from the users in your Permit environment
  (`/api/users`). Each task request sends the chosen user's key in a `user` header.
- The task API (`/api/tasks`) answers 401 without that header. It then calls `permit.check()` with
  the user key, the lowercase HTTP method as the action and `Task` as the resource, and answers 403
  `{ "message": "forbidden" }` when Permit denies it.
- The `user` header stands in for authentication so you can switch users in one click. A real app
  takes the user from its session and never trusts a header the browser sets; see
  [next-todo-auth0](../next-todo-auth0) for that.

Stack: Next.js 16 (Pages Router), React 19, MUI 9, `permitio` 2.7, Cypress 16, a local PDP
(`permitio/pdp-v2`) in Docker Compose.

## The policy

`pnpm run setup` (or the Compose `setup` service) writes this policy and four demo users to your
Permit environment. It is safe to run again: it updates what exists.

The `Task` resource has one action per HTTP method of `/api/tasks`: the list sends `GET` to load the
tasks, `POST` to add one, `PUT` to save an edited task, `PATCH` to tick its checkbox and `DELETE` to
remove it.

| Role        | `get`   | `post`  | `put`   | `patch` | `delete` |
| ----------- | ------- | ------- | ------- | ------- | -------- |
| `admin`     | Allowed | Allowed | Allowed | Allowed | Allowed  |
| `editor`    | Allowed | Allowed | Denied  | Denied  | Denied   |
| `moderator` | Allowed | Denied  | Allowed | Denied  | Denied   |
| `user`      | Allowed | Denied  | Denied  | Allowed | Denied   |

| User           | Key                         | Role        |
| -------------- | --------------------------- | ----------- |
| Thor Admin     | `admin@permit-todo.app`     | `admin`     |
| Donkey Editor  | `editor@permit-todo.app`    | `editor`    |
| Goal Moderator | `moderator@permit-todo.app` | `moderator` |
| Equal Viewer   | `viewer@permit-todo.app`    | `user`      |

The users get their role in the `default` tenant. Keys are case-sensitive: the resource is `Task`,
as in the posts.

![The Permit Policy Editor in table view: the Task resource's delete, get, patch, post and put actions against the admin, editor, moderator and user roles, ticked as in the table above](screenshots/console-policy.png)

## Run it with Docker Compose

You need Docker and a [Permit.io account](https://app.permit.io/).

```sh
cp .env.example .env
```

Set `PERMIT_API_KEY` in `.env`: on Permit's [Projects page](https://app.permit.io/projects), open
the environment's menu and choose **Copy API Key**. Use an environment made for this example. Then:

```sh
docker compose up --build
```

Compose starts the PDP, runs `setup` (the policy and the users), then starts the app on
[http://localhost:3000](http://localhost:3000). `APP_PORT` and `PDP_PORT` in `.env` change the host
ports. Stop it with `docker compose down`.

## Run it in dev mode

You need Node.js 24 and pnpm (`corepack enable` gives you the version in `package.json`).

```sh
cp .env.example .env    # and set PERMIT_API_KEY as above
pnpm install
pnpm run setup          # writes the policy and the users
docker compose up -d pdp
pnpm dev
```

The app reads `.env` and asks the PDP at `http://localhost:7766` (`PERMIT_PDP_URL` to change it).
Without a local PDP, set `PERMIT_PDP_URL=https://cloudpdp.api.permit.io` to use Permit's cloud PDP,
which answers RBAC checks like this example's.

## Try it

1. Open [http://localhost:3000](http://localhost:3000) and choose **Donkey Editor**.
2. Add a task. It appears in the list: editors may `post`.
3. Delete a task. `DELETE /api/tasks` answers 403, the page shows `forbidden` in a red alert, and
   the task stays.
4. Choose **Goal Moderator** and click a task's text to edit it. Saving works (`put`); ticking its
   checkbox (`patch`) is forbidden.
5. In the Permit dashboard, open **Directory** and give Donkey Editor the `admin` role. Delete the
   task again: it disappears.

## Run the Cypress tests

`cypress/e2e/permissions.cy.ts` is the posts' test: for each user it chooses the user, tries to add,
edit, tick and delete a task, and checks that each allowed action changes the list and each denied
one shows `forbidden` (the `verifyForbiddenError` command in `cypress/support/commands.ts`). The
tests run in order and share the server's task list.

Against your Permit environment, with the app running on port 3000 (Compose or `pnpm dev`) and the
policy unchanged:

```sh
pnpm exec cypress install   # once: pnpm skips the package's postinstall, which downloads Cypress
pnpm cypress:open           # the Cypress app, as in the post
pnpm cypress:run            # or headless
```

Tasks live in the server's memory, so restart the app before running the suite again.

Headless against a mock Permit, as CI runs it, with no Permit account:

```sh
pnpm build
pnpm test:e2e
```

`e2e/run.ts` starts `e2e/mock-permit.ts`, which answers `permit.check()` from the policy in
`scripts/policy.ts` and lists the four users, then starts the built app on port 3100 against it and
runs `cypress run` (`E2E_APP_PORT`, `E2E_PERMIT_PORT` change the ports). On a failure,
`cypress/screenshots/` holds a screenshot of the failed test.

## How it works

- `pages/index.tsx`: the user picker and the task list. Each control calls `/api/tasks` through
  `lib/api.ts` with the matching HTTP method and the `user` header.
- `pages/api/tasks.ts`: reads the `user` header (401 without one), then calls
  `permit.check(user, method.toLowerCase(), 'Task')` (403 on a deny, 502 when the PDP can't be
  reached) before it touches the task list.
- `pages/api/users.ts`: lists the environment's users with `permit.api.users.list()`, page by page,
  for the picker.
- `scripts/setup.ts` and `scripts/policy.ts`: write the resource, the roles and the users with
  `permit.api.resources`, `permit.api.roles` and `permit.api.users`.
- `lib/permit.ts` and `lib/config.ts`: the Permit client, configured from `PERMIT_API_KEY`,
  `PERMIT_API_URL` and `PERMIT_PDP_URL`.

Tasks live in the server's memory: they start again from three sample tasks on each restart.

## Following the posts

This folder holds the app as both posts leave it. Each post starts from a commit of the original
repo, [permitio/permit-next-todo-starter](https://github.com/permitio/permit-next-todo-starter):

| Post                                                                                                    | Starting point                                                                                             | What the post adds                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [How to Add RBAC in Next.js](https://www.permit.io/blog/how-to-add-rbac-in-nextjs)                      | [`eb5b432`](https://github.com/permitio/permit-next-todo-starter/tree/eb5b432) (branch `next-tutorial`)    | The `Task` resource, roles and users in Permit, a local PDP, and `permit.check()` in `pages/api/tasks.ts`                                                                                          |
| [Testing App Permissions with Cypress](https://www.permit.io/blog/testing-app-permissions-with-cypress) | [`0fdeca1`](https://github.com/permitio/permit-next-todo-starter/tree/0fdeca1) (branch `cypress-tutorial`) | The starting point already has the user picker, `/api/users` and the Cypress suite. The post walks through the tests, then adds the 401 and 403 checks to `pages/api/tasks.ts` that make them pass |

To follow a post step by step, check out its starting point in the original repo. What differs
here from the posts' code:

- The posts' SDK token variable is `PERMIT_SDK_TOKEN`; here it is `PERMIT_API_KEY`, and the PDP and
  API addresses come from `PERMIT_PDP_URL` and `PERMIT_API_URL`.
- The RBAC post checks a fixed user. Here the user comes from the picker, as in the Cypress post.
- `pnpm run setup` creates the policy and the users that the posts create by hand in the Permit
  dashboard.
- The Cypress tests find controls by their accessible names (`aria-label`) rather than by MUI icon
  `data-testid`s, which MUI leaves out of production builds.
- `/api/users` uses `permit.api.users.list()`, the current SDK's call for `permit.api.listUsers()`.

## Checks

```sh
pnpm install --frozen-lockfile
pnpm audit --audit-level=low
pnpm lint      # oxlint, oxfmt, strict tsc for the app and the Cypress tests
pnpm test      # vitest
```

The unit tests call the API routes and the setup script with the Permit SDK replaced by a fake
(`test/permit-fake.ts`), and check the mock's decisions against the policy table, so they need no
Permit account.

## Screenshots

Taken against a local Permit environment and PDP set up by `pnpm run setup`.

The user picker, filled from Permit's users:

![The user picker open on the four demo users](screenshots/user-picker.png)

An `editor` may add a task:

![Donkey Editor's list with the new task Learn Cypress](screenshots/editor-add-task.png)

but not delete one. Permit denies `delete`, the API answers 403 and the task stays:

![Donkey Editor's delete denied with a forbidden alert](screenshots/editor-delete-forbidden.png)

A `moderator` may edit a task:

![Goal Moderator editing Learn Cypress to Learn Cypress and Next.js](screenshots/moderator-edit-task.png)

A `user` may only read and tick tasks, so adding one is denied:

![Equal Viewer's new task denied with a forbidden alert](screenshots/viewer-add-forbidden.png)

An `admin` may do everything:

![Thor Admin's task list](screenshots/admin-tasks.png)

The users and their roles in Permit's **Directory**:

![The Permit Directory with the four demo users and their roles](screenshots/console-directory.png)

## Credits

The app and both posts are by Gabriel L. Manor ([@gemanor](https://github.com/gemanor)), from
[permitio/permit-next-todo-starter](https://github.com/permitio/permit-next-todo-starter)
(Apache-2.0, see `LICENSE`).
