# RBAC in React (TaskFlow)

TaskFlow is a task management dashboard whose React app shows each card and button only when [Permit.io](https://www.permit.io) allows the current user. The browser asks a small Express permission service, and the service asks Permit's policy decision point (PDP). It is the app from the Permit blog post [Implementing Role Based Access Control (RBAC) in React](https://www.permit.io/blog/implementing-react-rbac-authorization).

Built with React Router 8 (framework mode, server-rendered), React 19, Tailwind CSS 4, and Express 5 with the `permitio` SDK, with a local Permit PDP in Docker Compose.

[![The TaskFlow dashboard as Alex Smith, an admin: every summary card, and the Projects, Tasks, Teams, Reports and Settings cards with all their buttons](screenshots/overview-admin.png)](screenshots/overview-admin.png)

## What it shows

- **Permission checks in React**: the `usePermissions` hook (`app/usePermissions.ts`) asks the permission service about every action on every resource in one request, and the dashboard (`app/dashboard/overview.tsx`) renders a card only if `permissions['read:<resource>']` is true, and its main button only if `create` (or `update` for settings) is.
- **A permission service**: `server/app.ts` keeps the Permit API key on the server. It answers `GET /?user=&action=&resource=` with `{ "permitted": true }`, and `POST /bulk` with one boolean per check, from one `permit.bulkCheck()` call.
- **RBAC**: four roles, defined in Permit rather than in the React code. Change a role in Permit and the dashboard follows, without a rebuild.

## The personas

There is no sign-in. The header's **Signed in as** picker stands in for it, and keeps the choice in the URL (`/overview?user=jane.doe@taskflow.com`). The setup service creates these users, each with one role in the `default` tenant, following the post's table:

| User                       | Role            | Projects                     | Tasks                        | Teams                        | Reports                      | Settings     |
| -------------------------- | --------------- | ---------------------------- | ---------------------------- | ---------------------------- | ---------------------------- | ------------ |
| `alex.smith@taskflow.com`  | admin           | create, read, update, delete | create, read, update, delete | create, read, update, delete | create, read, update, delete | read, update |
| `jane.doe@taskflow.com`    | project_manager | create, read, update         | create, read, update         | read                         | read                         | none         |
| `jamie.chen@taskflow.com`  | team_member     | read                         | create, read, update         | none                         | read                         | none         |
| `taylor.wong@taskflow.com` | viewer          | read                         | read                         | none                         | read                         | none         |

Pick each user in turn: Alex sees every card and button, Jane loses Settings and the Add Member and Generate Report buttons, Jamie sees Projects, Tasks and Reports with only Add Task, and Taylor sees the same three cards with no buttons. The **What … may do** table at the bottom of the page lists Permit's answer to each check.

## Requirements

- Docker with Compose.
- A Permit.io environment made for this example, and its API key (Permit dashboard: **Settings > API Keys**). The setup service writes this example's policy and demo users into it, so don't use an environment you need for anything else.
- For dev mode: Node 24 (see `.nvmrc`) and pnpm (`corepack enable`).

## Run it with Docker Compose

1. `cp .env.example .env` and set `PERMIT_API_KEY` in `.env`.
2. `docker compose up --build`
3. Open http://localhost:3000 and press **Dashboard**.

Compose starts four services:

- **`pdp`**: Permit's policy decision point (`permitio/pdp-v2`), connected to your environment, on port 7766.
- **`setup`**: creates the resources, roles and demo users in your environment through Permit's API (`setup/setup.ts`), then exits. These are the steps the post does by hand in the Permit dashboard. It is safe to re-run: `docker compose run --rm setup`.
- **`server`**: the permission service on http://localhost:4000, started once `setup` has finished and the PDP is healthy. It sends every check to the PDP.
- **`web`**: the React Router app on http://localhost:3000, served by `react-router-serve`.

`APP_PORT`, `PERMISSIONS_PORT` and `PDP_PORT` in `.env` change the host ports; Compose passes the new addresses to the app and to the service's CORS setting. Open the app as `localhost`, not `127.0.0.1`: the service only answers the app's origin. To use a Permit backend running on this machine, set `PERMIT_API_URL=http://host.docker.internal:8000`.

The post's test of the service works too:

```
curl 'http://localhost:4000/?user=jane.doe@taskflow.com&action=update&resource=projects'
{"permitted":true}
```

Stop it with `docker compose down`.

## Run it in dev mode

1. `cp .env.example .env` and set `PERMIT_API_KEY`. Leave `PERMIT_PDP_URL=http://localhost:7766`.
2. `corepack enable && pnpm install --frozen-lockfile`
3. Start only the PDP: `docker compose up -d pdp`
4. Create the policy and the demo users: `pnpm seed`
5. Start the permission service: `pnpm dev:server` (http://localhost:4000, restarted on every change).
6. In another terminal, start the app: `pnpm dev`, then open http://localhost:3000.

## How it works

`app/permissions.ts` lists every check the dashboard needs: `create`, `read`, `update` and `delete` on `projects`, `tasks`, `teams` and `reports`, and `read` and `update` on `settings`. When the overview opens, and whenever you pick another user, `usePermissions(user.id)` posts that list to the service:

```
POST http://localhost:4000/bulk
{ "user": "jane.doe@taskflow.com",
  "resourcesAndActions": [{ "action": "create", "resource": "projects" }, ...] }
```

The service checks the body, asks the PDP about all 18 checks in one `permit.bulkCheck()` call (`server/app.ts`), and answers with 18 booleans in the same order. The hook turns them into an object keyed `action:resource`, and the dashboard reads it:

```tsx
{
  permissions['read:projects'] && (
    <div className="rounded bg-white p-6 shadow">
      <h2 className="text-xl font-semibold">Projects</h2>
      {permissions['create:projects'] && <button>New Project</button>}
      ...
    </div>
  );
}
```

Until the answers arrive the page shows "Loading...", so nothing protected renders early. If the service fails, or answers something other than one boolean per check, the page shows the error and no cards. Picking another user aborts the request for the previous one.

The service's address reaches the browser through the root route's `loader` (`app/root.tsx`), from `PERMISSIONS_URL`, so a different port needs no rebuild.

**Hiding a button is not enforcement.** The cards' buttons in this demo do nothing; in a real app, every API route behind them must ask Permit too, as the post's "Backend Enforcement" section shows. The [express-rbac](../express-rbac) example does that. The service also answers for any user the request names, because the demo has no sign-in: take the user from your session instead.

## The policy

`setup/policy.ts` holds the policy as data, and `setup/setup.ts` writes it:

- **Resources**: `projects`, `tasks`, `teams` and `reports` (`create`, `read`, `update`, `delete`), and `settings` (`read`, `update`).
- **Roles**: `admin`, `project_manager`, `team_member` and `viewer`, with the permissions in the personas table.
- **Users**: the four in `app/data/users.ts`, synced with their names and emails, each with their role in the `default` tenant.

## Screenshots

Taken against a local Permit in a 1440×900 browser at 2× pixel density.

Jane Doe, a project manager, has no Settings card, and no Add Member or Generate Report button:

![The dashboard as Jane Doe: New Project and Add Task buttons, Teams and Reports cards without buttons, no Settings card](screenshots/overview-project-manager.png)

Jamie Chen, a team member, sees Projects, Tasks and Reports, and may only add tasks:

![The dashboard as Jamie Chen: no Team Members summary, the Projects, Tasks and Reports cards, and only the Add Task button](screenshots/overview-team-member.png)

Taylor Wong, a viewer, sees the same three cards with no buttons:

![The dashboard as Taylor Wong: the Projects, Tasks and Reports cards with no buttons](screenshots/overview-viewer.png)

Further down, Permit's answers for Taylor: `read` on projects, tasks and reports, everything else denied:

![The What Taylor Wong may do table: read allowed on projects, tasks and reports, every other check denied](screenshots/overview-viewer-permissions.png)

The policy the setup service created, in the Permit console's policy editor:

![The Permit policy editor: the Admin, Project Manager, Team Member and Viewer roles against the projects and reports actions](screenshots/permit-policy.png)

The demo users and their roles, in the Permit console's directory:

![The Permit directory: the four TaskFlow users with the admin, project_manager, team_member and viewer roles](screenshots/permit-users.png)

## Checks

Lint (oxlint, oxfmt, strict TypeScript after `react-router typegen`) and test:

```
pnpm lint
pnpm test
```

`pnpm fix` applies the fixes both tools can make. Comments wrap at 100 columns: oxfmt rewraps JSDoc comments, and a local oxlint rule, `tools/comment-width.ts`, rewraps `//` comments.

The unit tests need neither a PDP nor a Permit account. They cover the permission service's routes with a fake `permitio` client (allow, deny, invalid input, Permit failures, CORS), the hook's request and its error paths, the setup script and the policy, and the mock PDP.

### Browser tests

`e2e/smoke.spec.ts` drives the built app in Chromium (1440×900) with [Playwright](https://playwright.dev). It opens the dashboard as every demo user and checks that each sees exactly the cards and buttons their role allows, and that the permissions table marks every check as the policy says. It also switches users from the header, opens the dashboard from the home page, shows the error when the service fails, and calls the service directly the way the post does. Any console error, uncaught exception or failed request in the browser fails the test.

Playwright starts `e2e/mock-pdp.ts`, a stand-in for the PDP that answers from `e2e/pdp-decisions.ts` (a unit test keeps it in step with `setup/policy.ts`), the permission service, and the built app. No Permit account or `.env` is needed.

```
pnpm exec playwright install chromium   # once
pnpm test:e2e
```

CI runs the dependency audit, lint, types, unit tests, browser tests and the Docker build on every push and pull request that changes this folder (`.github/workflows/react-rbac.yaml`). Install the repository's prek hooks to run the same checks before each commit (see the [repository README](../README.md)).

## Origin

This example comes from [permitio/permit-react-demo](https://github.com/permitio/permit-react-demo), written by [Timonwa Akintokun](https://github.com/Timonwa) for the blog post. That repository has the finished app in `app/` and `server/`, and the post's starting point, with role checks hard-coded in the components, in `_setup/` (commit `1c80b0e`).

Changes from the original:

- Upgraded to React Router 8, React 19.3, Vite 8, Tailwind CSS 4.3, Express 5 and `permitio` 2.7, with strict TypeScript, pnpm and exact versions. The service is TypeScript now, and runs from the same package as the app.
- The service reads the Permit key and PDP address from the environment instead of a key in the code, checks its input, answers 400 or 502 instead of hanging when a check fails, uses `permit.bulkCheck()` for `POST /bulk`, and lets only the app's origin call it (the original allowed any origin).
- The hook checks the service's answer, reports failures, stops loading when there is no user, and aborts a stale request when the user changes.
- A user picker in the header replaces editing `layout.tsx` to change the user, and a table lists Permit's answer to each check.
- Docker Compose, a setup script that creates the policy and users, tests, and CI. The avatars are initials instead of photos from randomuser.me, and the app loads no web fonts, so it makes no third-party requests.
