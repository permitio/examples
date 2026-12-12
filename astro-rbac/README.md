# Astro blog with RBAC from Permit.io

An [Astro](https://astro.build) blog whose pages and actions [Permit.io](https://www.permit.io)
authorizes by role. It is the app of the blog post
[How to Implement RBAC (Role-Based Access Control) in Astro Framework](https://www.permit.io/blog/how-to-implement-rbac-role-based-access-control-in-astro-framework).

[![The blog list as an Employee: four posts, each with Read, Edit and Delete buttons, and the signed-in user above them](screenshots/blog-list.png)](screenshots/blog-list.png)

- Two roles on one resource, as in the post: an **Admin** may read, update and delete a `Blog`; an
  **Employee** may only read.
- Before rendering a page, the server asks Permit whether the user may `read` blogs, and answers
  403 when it may not.
- Edit and delete ask Permit first, through the app's `/api/getPermissions.json` route, and change
  the list only when Permit permits.

It was moved here from
[permitio/Astro-Framework-RBAC-Example](https://github.com/permitio/Astro-Framework-RBAC-Example),
written by [Gabriel Manor](https://github.com/gemanor), and updated to Astro 7, React 19 and the
current Permit SDK.

Stack: Astro 7 (server output, Node adapter), React 19, `permitio` 2.7, a local PDP
(`permitio/pdp-v2`) in Docker Compose.

## The policy

`pnpm run setup` (or the Compose `setup` service) writes the policy the post builds by hand in
Permit's UI. It is safe to run again: it updates what exists.

| Role       | `read`  | `update` | `delete` |
| ---------- | ------- | -------- | -------- |
| `admin`    | Allowed | Allowed  | Allowed  |
| `employee` | Allowed | Denied   | Denied   |

The resource is `Blog` (keys are case-sensitive) and the tenant is `blog-tenant`. Setup also
creates the user in `src/utils/user.json` (`blog-user`) with the `employee` role in that tenant.
If the user already has a role there, setup keeps it, so a role you change in Permit stays.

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

Compose starts the PDP, runs `setup` (the policy and the user, then a wait until the PDP answers
with them), then starts the app on [http://localhost:4321](http://localhost:4321). `APP_PORT` and
`PDP_PORT` in `.env` change the host ports. For a Permit backend running on your machine, set
`PERMIT_API_URL=http://host.docker.internal:8000`. Stop it with `docker compose down`.

## Run it in dev mode

You need Node.js 24 and pnpm (`corepack enable` gives you the version in `package.json`).

```sh
cp .env.example .env    # and set PERMIT_API_KEY
pnpm install
pnpm run setup          # writes the policy and the user
pnpm dev
```

`pnpm dev` serves the app on [http://localhost:4321](http://localhost:4321) and reads `.env`.
Without `PERMIT_PDP_URL`, checks go to Permit's cloud PDP (`https://cloudpdp.api.permit.io`), which
answers RBAC checks like this example's, as the post does. To use the Compose PDP instead, run
`docker compose up -d pdp` and set `PERMIT_PDP_URL=http://localhost:7766`.

To follow the post and build the policy in Permit's UI yourself, skip `pnpm run setup`: create the
`Blog` resource, the roles, the `blog-tenant` tenant and a user as the post shows, and put the
user's key and email in `src/utils/user.json`.

## Try it

1. Open [http://localhost:4321](http://localhost:4321). You are `blog-user`, an Employee.
2. Click **Delete post** on a post. Permit denies `delete`, the page says so, and the post stays.
   **Edit post**, then **Save**, is denied the same way.
3. Click **Read post**. Permit allows `read`, and the post opens.
4. In Permit, open **Directory**, choose the **Blog tenant**, and give `blog-user` the `admin`
   role instead of `employee`.
5. Edit and delete again. Both work now; there is no need to reload.
6. Remove both roles from the user and reload: every page answers 403.

Renamed and deleted posts live in the page only: a reload brings the four posts back.

## How it works

- `src/lib/access.ts`: the one question the app asks Permit,
  `permit.check(user.key, operation, { type: 'Blog', tenant: 'blog-tenant' })`, and the user from
  `src/utils/user.json`.
- `src/pages/api/getPermissions.json.ts`: `GET /api/getPermissions.json?operation=update` answers
  `{"status": "permitted"}` or `{"status": "not-permitted"}`, 400 for an operation the policy
  doesn't have, and 502 when the PDP gives no answer (`src/lib/permission-answer.ts`).
- `src/middleware.ts`: before every page, checks `read` (`src/lib/read-guard.ts`), and answers 403
  on a deny and 502 when the PDP gives no answer. API routes and static files pass through.
- `src/components/BlogList.tsx`: the list. Edit and delete call the API route, change the list
  only on `permitted`, and show what Permit decided.
- `scripts/setup.ts` and `scripts/policy.ts`: write the policy and the user with
  `permit.api.resources`, `roles`, `tenants` and `users`, then wait until the PDP lets the user
  read.

The example has no sign-in: like the post, it acts as the user in `src/utils/user.json`. A real
app takes the user's key from its session, and checks on the server route that changes the data,
not only before changing the page.

## Changes from the original

- Astro 7 (was 4), React 19 (was 18), `permitio` 2.7.7 (was 2.4), TypeScript with the strictest
  settings, pnpm. The Vercel adapter, Supabase, nanostores and jwt-decode, which nothing used, are
  gone; the app runs on the Node adapter, in Docker too.
- The API route took the user key from the query string, so any caller could ask as any user. It
  uses the server's user and ignores an `id` in the request.
- The page called `http://localhost:4321/api/...`, which broke on any other host or port. It calls
  `/api/...`.
- A denied action did nothing on the page; it says that Permit denied it. A failed check answered
  500 with an empty error object; it answers 502 with the reason in the log.
- The photos were in `images/`, which Astro doesn't serve, so they never showed. They are in
  `public/images/`, at 1600 px wide.
- Post pages linked to category and author pages that don't exist. The links are gone.
- Pages had no permission check; they check `read` on the server now.
- The environment variable is `PERMIT_API_KEY` (was `PERMIT_TOKEN`). `PERMIT_PDP_URL` chooses
  the PDP (the original always used the cloud PDP).
- The post's policy was made by hand in Permit's UI. `setup` writes it, with the user.
- The original's README was Astro's starter template.

## Checks

```sh
pnpm install --frozen-lockfile
pnpm audit --audit-level=low
pnpm lint      # oxlint, oxfmt, astro check (strict TypeScript)
pnpm test      # vitest
```

The unit tests cover the API route, the read check, the browser's call to the route, the setup
script's requests and its wait for the PDP, with the Permit SDK replaced by a fake
(`test/permit-fake.ts`), so they need no Permit account. CI runs these, the end-to-end tests below,
a dependency audit and the Docker build on every push and pull request that changes this folder
(`.github/workflows/astro-rbac.yaml`).

## End-to-end tests

Playwright runs the built app against `e2e/mock-pdp.ts`, a stand-in PDP that answers
`permit.check()` from the roles in `scripts/policy.ts` and lets the test change the user's role:

- `e2e/api.spec.ts` sends HTTP requests: what the API answers each role, the 403 pages for a user
  with no role, and 502 when the PDP fails.
- `e2e/smoke.spec.ts` drives the blog in Chromium at 1440×900: an Employee's denied edit and
  delete, a post page, the same actions allowed after the role changes to Admin, and the message
  when the PDP fails. It fails on any browser error it doesn't expect.

```sh
pnpm exec playwright install --only-shell chromium   # once
pnpm build
pnpm test:e2e
```

It starts the app on port 4400 and the mock PDP on 7400 (`E2E_APP_PORT`, `E2E_PDP_PORT` to change
them). On a failure, `test-results/` holds a screenshot and a trace of the failed test.

## Screenshots

Taken against a local Permit environment and PDP, after `setup`.

As an Employee, deleting a post is denied:

![The blog list with a red message: Permit denied delete to blog-user, second blog is unchanged](screenshots/employee-delete-denied.png)

Reading one is allowed:

![The first blog post: its category, title, author, date and photo](screenshots/blog-post.png)

After the role changes to Admin, the first post is renamed and the fourth deleted:

![The blog list with a green message: Permit allowed delete, fourth blog is deleted; three posts left, the first renamed My first post](screenshots/admin-delete-allowed.png)

The policy setup wrote, in Permit's policy editor:

![Permit's policy editor: Admin may read, update and delete Blog; Employee may only read](screenshots/permit-policy.png)

The user and its role in the Blog tenant, in Permit's Directory:

![Permit's directory: blog-user with the employee role in Blog tenant](screenshots/permit-directory.png)

The blog photos are by Akin Cakiner, Don H, Halfcut Pokemon and Janis Fasel, from
[Unsplash](https://unsplash.com).

## License

This folder is licensed under Apache-2.0 (see [LICENSE](LICENSE)), the original repository's
license; the rest of the repository is MIT.
