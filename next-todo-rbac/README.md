# To-do list with role-based access and Playwright tests

A Next.js to-do list where you pick a user and [Permit.io](https://www.permit.io) decides, by that
user's role, which task actions the API allows. On top of the roles, one attribute-based (ABAC) rule
lets paid users change the tasks they added. A Playwright suite checks every user's permissions in
the browser. It is the finished app of two Permit blog posts:

- [How to Add RBAC in Next.js](https://www.permit.io/blog/how-to-add-rbac-in-nextjs): model the
  roles in Permit and check them in the task API.
- [Testing App Permissions with Cypress](https://www.permit.io/blog/testing-app-permissions-with-cypress):
  test each role's permissions end to end. The post uses Cypress; this folder runs the same tests
  with Playwright (see [Following the posts](#following-the-posts)).

[![The task list as Donkey Editor, whose role may not delete: a red alert says forbidden above the user picker and four tasks](screenshots/editor-delete-forbidden.png)](screenshots/editor-delete-forbidden.png)

- The page has a **Choose User** picker filled from the users in your Permit environment
  (`/api/users`). Each task request sends the chosen user's key in a `user` header.
- The task API (`/api/tasks`) answers 401 without that header. It then calls `permit.check()` with
  the user key, the lowercase HTTP method as the action and a `Task` with its `owner` attribute as
  the resource, and answers 403 `{ "message": "forbidden" }` when Permit denies it.
- The `user` header stands in for authentication so you can switch users in one click. A real app
  takes the user from its session and never trusts a header the browser sets; see
  [next-todo-auth0](../next-todo-auth0) for that.

Stack: Next.js 16 (Pages Router), React 19, MUI 9, `permitio` 3.1, Playwright 1.65, a local PDP
(`permitio/pdp-v2`) in Docker Compose.

## The policy

`pnpm run setup` (or the Compose `setup` service) writes this policy and six demo users to your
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

| User           | Key                         | Role        | `paid`  |
| -------------- | --------------------------- | ----------- | ------- |
| Thor Admin     | `admin@permit-todo.app`     | `admin`     | `false` |
| Donkey Editor  | `editor@permit-todo.app`    | `editor`    | `false` |
| Goal Moderator | `moderator@permit-todo.app` | `moderator` | `false` |
| Equal Viewer   | `viewer@permit-todo.app`    | `user`      | `false` |
| Penny Paid     | `penny@permit-todo.app`     | `editor`    | `true`  |
| Percy Paid     | `percy@permit-todo.app`     | `editor`    | `true`  |

The users get their role in the `default` tenant. Keys are case-sensitive: the resource is `Task`,
as in the posts.

### Paid users and their own tasks (ABAC)

The posts stop at roles. This rule comes from the original repo's `next-abac-tutorial` branch (see
[The next-abac-tutorial branch](#the-next-abac-tutorial-branch)):

- Each task has an `owner` attribute, the key of the user who added it. The three starting tasks
  belong to Thor Admin.
- Each user has a `paid` attribute (`true` or `false`).
- The user set **Paid users** (`paid_users`) holds the users whose `paid` is `true`. The resource
  set **Own tasks** (`own_tasks`) holds the tasks whose `owner` equals the key of the user in the
  check (`{"ref": "user.key"}`).
- Paid users may `put`, `patch` and `delete` their own tasks, whatever their role.

So Penny Paid, an editor, may add a task and then edit, tick and delete it, but not touch Percy
Paid's tasks or anyone else's. Donkey Editor, who doesn't pay, may still only add tasks.

The API sends the owner of the task stored on the server, never one from the request body, which
the browser controls.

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
Without a local PDP, set `PERMIT_PDP_URL=https://cloudpdp.api.permit.io` to use Permit's cloud PDP.
It answers the role checks, but not the paid-user rule: ABAC needs the local PDP.

## Try it

1. Open [http://localhost:3000](http://localhost:3000) and choose **Donkey Editor**.
2. Add a task. It appears in the list: editors may `post`.
3. Delete a task. `DELETE /api/tasks` answers 403, the page shows `forbidden` in a red alert, and
   the task stays.
4. Choose **Goal Moderator** and click a task's text to edit it. Saving works (`put`); ticking its
   checkbox (`patch`) is forbidden.
5. Choose **Penny Paid**, add a task, then edit, tick and delete it: all allowed, because she pays
   and the task is hers. Deleting **Learn Next.js**, Thor Admin's task, is forbidden.
6. In the Permit dashboard, open **Directory** and give Donkey Editor the `admin` role. Delete the
   task again: it disappears.

## Run the Playwright tests

`e2e/permissions.spec.ts` checks every user's permissions in the browser: for each user it chooses
the user, tries to add, edit, tick and delete a task, and checks that each allowed action changes
the list and each denied one shows `forbidden` (`expectForbidden`, which also closes the alert). Two
more tests cover the paid-user rule: Penny Paid changes her own task, and Percy Paid may not. The
tests run in order and share the server's task list.

Playwright needs its Chromium once:

```sh
pnpm exec playwright install chromium
```

Headless against a mock Permit, as CI runs it, with no Permit account:

```sh
pnpm build
pnpm test:e2e
```

`playwright.config.ts` starts `e2e/mock-permit.ts`, which answers `permit.check()` from the policy
in `scripts/policy.ts` (the roles and the paid-user rule) and lists the six users, then starts the
built app on port 3100 against it (`E2E_APP_PORT`, `E2E_PERMIT_PORT` change the ports). On a
failure, `test-results/` holds a screenshot and a trace of the failed test
(`pnpm exec playwright show-trace <trace.zip>` opens it).

Against your Permit environment and its PDP, with the app running (Compose or `pnpm dev`) and the
policy unchanged:

```sh
E2E_BASE_URL=http://localhost:3000 pnpm test:e2e
```

Tasks live in the server's memory, so restart the app before running the suite again.

## How it works

- `pages/index.tsx`: the user picker and the task list. Each control calls `/api/tasks` through
  `lib/api.ts` with the matching HTTP method and the `user` header.
- `pages/api/tasks.ts`: reads the `user` header (401 without one), finds the task a `PUT`, `PATCH`
  or `DELETE` names (404 when there is none), then calls
  `permit.check(user, method.toLowerCase(), { type: 'Task', attributes: { owner } })` (403 on a
  deny, 502 when the PDP can't be reached) before it touches the task list.
- `pages/api/users.ts`: lists the environment's users with `permit.api.users.list()`, page by page,
  for the picker.
- `scripts/setup.ts` and `scripts/policy.ts`: write the `paid` user attribute, the resource with
  its `owner` attribute, the roles, the condition sets and their rules, and the users with
  `permit.api.resourceAttributes`, `permit.api.resources`, `permit.api.roles`,
  `permit.api.conditionSets`, `permit.api.conditionSetRules` and `permit.api.users`.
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

To follow a post step by step, check out its starting point in the original repo. The testing post
walks through a Cypress suite. This folder now runs the same tests with Playwright; the Cypress
version the post walks through is kept at
[this folder as of commit `245b0db`](https://github.com/permitio/examples/tree/245b0db89be79ab7f68196dafcb48fa6f27220fd/next-todo-rbac).

What differs here from the posts' code:

- The posts' SDK token variable is `PERMIT_SDK_TOKEN`; here it is `PERMIT_API_KEY`, and the PDP and
  API addresses come from `PERMIT_PDP_URL` and `PERMIT_API_URL`.
- The RBAC post checks a fixed user. Here the user comes from the picker, as in the testing post.
- `pnpm run setup` creates the policy and the users that the posts create by hand in the Permit
  dashboard.
- The Cypress post's suite is now a Playwright suite, `e2e/permissions.spec.ts`, with the same
  tests. It finds controls by their accessible names rather than by MUI icon `data-testid`s, which
  MUI leaves out of production builds.
- `/api/users` uses `permit.api.users.list()`, the current SDK's call for `permit.api.listUsers()`.
- Tasks have an `owner`, and the check sends it, for the paid-user rule. The posts' role table is
  unchanged: no role's decision depends on the owner.

### The next-abac-tutorial branch

The original repo's `next-abac-tutorial` branch
([`f06e88f`](https://github.com/permitio/permit-next-todo-starter/tree/f06e88f)) started an ABAC
version of this app that no post published, and its open pull request
[#2](https://github.com/permitio/permit-next-todo-starter/pull/2) (branch
`next-abac-tutorial-with-serverless`) made it run in Next.js middleware. What it did and where it is
here:

- **Tasks with an owner and users who pay.** The branch added `owner` to each task and gave its demo
  users a `paid` claim. Here those are Permit attributes with the rule above.
- **The check in `middleware.ts`.** The branch moved `permit.check()` into Next.js middleware, which
  ran on the Edge runtime, where the `permitio` SDK's HTTP client didn't work: pull request #2
  swapped in the `permitio-serverless` package and a fetch adapter for axios. Here the check stays
  in `pages/api/tasks.ts`, on Node.js with the regular SDK. The rule needs the stored task's
  owner, which only the route has: the branch sent the request body as the resource attributes,
  so the browser chose the owner it was checked against.
- **Demo users as JWTs.** The page sent hard-coded HS256 demo JWTs (with `sub` and `paid` claims,
  never verified) in a `user` header, while the middleware read `authorization`, so every request
  ran as `admin`. Here the picker sends the user key, and `paid` lives in Permit.
- **401 on a deny.** The branch's middleware answered a deny with 401. Here, as in the testing
  post, 401 means no user and a deny is 403.

## Checks

```sh
pnpm install --frozen-lockfile
pnpm audit --audit-level=low
pnpm lint      # oxlint, oxfmt, strict tsc for the app and the Playwright tests
pnpm test      # vitest
```

The unit tests call the API routes and the setup script with the Permit SDK replaced by a fake
(`test/permit-fake.ts`), and check the mock's decisions against the policy table, so they need no
Permit account.

## Screenshots

Taken against a local Permit environment and PDP set up by `pnpm run setup`.

The user picker, filled from Permit's users:

![The user picker open on the six demo users](screenshots/user-picker.png)

An `editor` may add a task:

![Donkey Editor's list with the new task Learn Playwright](screenshots/editor-add-task.png)

but not delete one. Permit denies `delete`, the API answers 403 and the task stays:

![Donkey Editor's delete denied with a forbidden alert](screenshots/editor-delete-forbidden.png)

A `moderator` may edit a task:

![Goal Moderator editing Learn Playwright to Learn Playwright and Next.js](screenshots/moderator-edit-task.png)

A `user` may only read and tick tasks, so adding one is denied:

![Equal Viewer's new task denied with a forbidden alert](screenshots/viewer-add-forbidden.png)

An `admin` may do everything:

![Thor Admin's task list](screenshots/admin-tasks.png)

Penny Paid, a paid editor, edited and ticked the task she added:

![Penny Paid's list with her edited, ticked task Test the ABAC rule, Added by Penny Paid](screenshots/paid-edit-own-task.png)

Percy Paid, also paid, may not delete it. It isn't his:

![Percy Paid's delete of Penny Paid's task denied with a forbidden alert](screenshots/paid-delete-others-forbidden.png)

The users and their roles in Permit's **Directory**:

![The Permit Directory with the six demo users and their roles](screenshots/console-directory.png)

## Credits

The app and both posts are by Gabriel L. Manor ([@gemanor](https://github.com/gemanor)), from
[permitio/permit-next-todo-starter](https://github.com/permitio/permit-next-todo-starter)
(Apache-2.0, see `LICENSE`). Gabriel also wrote the `next-abac-tutorial` branch, and Oded BD
([@obsd](https://github.com/obsd)) its serverless pull request.
