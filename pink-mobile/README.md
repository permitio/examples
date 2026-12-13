# Pink Mobile

A phone plan management app whose every action asks [Permit.io](https://www.permit.io) first. A manager, representatives and customers share one policy that combines role-based (RBAC), relationship-based (ReBAC) and attribute-based (ABAC) access control, and a local Permit PDP makes the decisions.

The tabs at the top of the page stand in for sign-in: each tab acts as a different user, and the page sends that user's key in the `X-User` header. In production, the identity provider authenticates users; Permit only authorizes them.

The Permit docs explain the policy model step by step: [Teleco demo application](https://docs.permit.io/modeling/pink-mobile).

[![The Representative tab: Sirius Black has opened Harry Potter's account, which Permit allows because Sirius is an editor on it, and the VIP plan shows with a Change plan button](screenshots/representative-sirius-harry.png)](screenshots/representative-sirius-harry.png)

## What's in it

- **A Next.js app** (Pages Router, Chakra UI). The API routes in `pages/api` ask Permit through the `permitio` SDK before they read or change anything (http://localhost:3000).
- **`lib/policy.ts`**: the policy and the demo data. `scripts/setup.ts` writes them to your Permit environment, and is safe to re-run.
- **`scripts/check-policy.ts`**: asks a running PDP the questions the routes ask, and compares the answers with the demo's starting state.
- **`docker-compose.yml`**: the PDP (`permitio/pdp-v2`), a one-shot `setup` service, and the app.

## The policy

| Resource          | Actions          | Roles and relations                                                                         |
| ----------------- | ---------------- | ------------------------------------------------------------------------------------------- |
| `representatives` | `list`, `assign` |                                                                                             |
| `users`           | `list`, `create` |                                                                                             |
| `account`         | `manage`, `view` | `owner` (manage, view), `editor` (view), `member` (view)                                    |
| `plan`            | `change`, `view` | `parent` relation to an account; `editor` (change, view), granted to the account's `editor` |

- **RBAC**: the `manager` role may list and assign representatives, list users, and view accounts and plans. The `representative` role may list users.
- **ReBAC**: each customer's account is the `parent` of their plan, so a representative who is an `editor` on `account:harry` is an `editor` on `plan:harry`.
- **ABAC**: the `blocked` user attribute splits users into `active_users` and `blocked_users`. The `owned_plans` resource set matches plans whose `owner` is the user. Active users may view and change the plans they own; blocked users may only view them.

## The personas

| User                                      | Tab            | Starting state                                         |
| ----------------------------------------- | -------------- | ------------------------------------------------------ |
| Albus Dumbledore (`albus@pink.mobile`)    | Manager        | `manager`                                              |
| Sirius Black (`sirius@pink.mobile`)       | Representative | `representative`, `editor` on `account:harry`          |
| Luna Lovegood (`luna@pink.mobile`)        | Representative | `representative`, `editor` on `account:ron`            |
| Harry Potter (`harry@potter.io`)          | Customer       | `owner` of `account:harry`, VIP plan                   |
| Hermione Granger (`hermione@granger.app`) | Customer       | `member` of `account:harry`, owns no account, VIP plan |
| Ron Weasley (`ron@weasley.me`)            | Customer       | `owner` of `account:ron`, Standard plan, `blocked`     |

### What to try

**Representative tab.** Pick a representative, then a customer:

- Sirius and Harry: the plan shows, and Sirius can change it.
- Sirius and Ron: denied, because Sirius is not an editor on Ron's account.
- Any representative and Hermione: denied, because Hermione is not an account owner.
- Luna and Ron: the plan shows, but changing it is denied, because Ron is blocked.

**Manager tab.** Assign `ron@weasley.me` to Sirius. Sirius can now open Ron's account in the Representative tab; changing Ron's plan is still denied, because Ron is blocked. Unassign Ron to undo it.

**Customer tab.** Harry can change his own plan. Ron is denied because he is blocked, and Hermione because she does not own an account.

Running setup again puts every demo user's roles and attributes back to the starting state.

## Requirements

- Docker with Compose. For dev mode, also Node 24 (see `.nvmrc`).
- A Permit.io environment made for this example, and its API key. Setup creates the resources, roles and condition sets above in it, and resets the six demo users each time it runs.

## Run it with Docker Compose

1. Copy `.env.example` to `.env` and set `PERMIT_API_KEY`.
2. Start it: `docker compose up --build`. Compose starts the PDP, runs `setup` once (it creates the policy and the demo data, then exits), and starts the app once setup has finished and the PDP is healthy.
3. Open http://localhost:3000.

`APP_PORT` and `PDP_PORT` in `.env` change the host ports. To use a Permit backend running on this machine, set `PERMIT_API_URL=http://host.docker.internal:8000`; the PDP and the setup service use it.

Reset the demo while the stack runs with `docker compose run --rm setup`. The PDP receives each change from Permit within a few seconds.

## Run it in dev mode

1. Install: `corepack enable && pnpm install --frozen-lockfile`
2. Copy `.env.example` to `.env` and set `PERMIT_API_KEY`.
3. Start only the PDP: `docker compose up -d pdp`
4. Create the policy and the demo data: `pnpm seed`
5. Start the app: `pnpm dev`, then open http://localhost:3000.

## Check the policy against the PDP

```
pnpm check:policy
```

It asks the PDP at `PERMIT_PDP_URL` 17 questions, one line each, such as whether Sirius may change `plan:harry` and whether Ron may change his own plan, and exits with 1 if any answer differs from the starting state. With the Compose stack running, the same check runs inside it with `docker compose run --rm setup node scripts/check-policy.ts`. CI does not run it: it needs a PDP connected to a Permit environment.

## Where the application asks Permit

Every line that asks Permit carries a `// Permit check:` comment, and every line that writes to Permit a `// Permit write:` comment:

```
git grep -n "Permit check" pages
```

| Route                                                             | Persona                    | What Permit decides                                                                                                                                                                  |
| ----------------------------------------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/representative`                                         | Manager                    | `list` on `representatives`                                                                                                                                                          |
| `POST` and `DELETE /api/representative/:representative/:customer` | Manager                    | `assign` on `representatives`; a new assignment also needs the `representative` role. Then the representative's `editor` role on the customer's account is written                   |
| `GET /api/user`                                                   | Manager, representative    | `list` on `users`                                                                                                                                                                    |
| `GET /api/account/:customer`                                      | Representative             | the customer has `manage` on their account (they own it), and the representative has `view` on it                                                                                    |
| `POST /api/plan/:customer/:plan`                                  | Representative or customer | the customer has `manage` on their account (they own it); a representative also needs `change` on the customer's plan; and the customer must be active (`change` on a plan they own) |

`lib/authorizer.ts` wraps `permit.check()` and the SDK's API calls. The lists come from role assignments: `listRepresentatives` reads the `representative`, `editor` and `owner` assignments in parallel and joins them.

## Screenshots

Taken against a local Permit backend with the demo's starting data, at twice the screen resolution. The Representative tab with Sirius and Harry is at the top of this page.

**Manager.** The representatives and their customers; assigning Ron to Sirius; assigning an email that has no account.

![The Manager tab](screenshots/manager-representatives.png)
![Ron assigned to Sirius](screenshots/manager-ron-assigned-to-sirius.png)
![Assigning an unknown customer](screenshots/manager-assign-unknown-customer.png)

**Representative.** Sirius changes Harry's plan; Sirius may not open Ron's account; Luna may open Ron's account but not change the plan of a blocked customer.

![Confirming a plan change](screenshots/representative-change-plan-dialog.png)
![Harry moved to Standard by Sirius](screenshots/representative-sirius-harry-standard.png)
![Sirius denied Ron's account](screenshots/representative-sirius-ron-denied.png)
![Luna denied a plan change for blocked Ron](screenshots/representative-luna-ron-blocked.png)

**Customer.** Harry changes his own plan; Hermione, who owns no account, may not.

![Harry on the Standard plan](screenshots/customer-harry-standard.png)
![Hermione denied](screenshots/customer-hermione-denied.png)

## CI/CD with a Permit environment per pull request

`github-actions/` holds three GitHub Actions workflows that give each pull request its own Permit environment, check the policy in it, and merge it into production when the pull request merges. They are the original repository's workflows, which the posts [How Custom GitHub Actions Enabled Us to Streamline Thousands of CI/CD Pipelines](https://www.permit.io/blog/streamline-cicd-with-custom-github-actions) and [Launch Week Day 4: Intelligent Integrations](https://www.permit.io/blog/launch-week-4-integrations) walk through, brought up to date. GitHub runs only the workflows in a repository's root `.github/workflows`, so they never run here; this folder's CI lints them with actionlint and zizmor.

They act only on pull requests with the `permissions` label, and name the environment after the pull request number: `pr-<number>`.

| File           | Workflow                 | Runs when                                            | What it does                                                                                                                                                                                              |
| -------------- | ------------------------ | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `new-env.yaml` | `demo-new-env`           | the pull request opens or reopens, or gets the label | Copies `production` to a new environment `pr-<number>` with the [copy environment API](https://api.permit.io/v2/redoc#tag/Environments/operation/copy_environment). Does nothing if `pr-<number>` exists. |
| `run-pdp.yaml` | `demo-run-pdp-and-tests` | each push to the pull request                        | Fetches the API key of `pr-<number>`, writes the pull request's `lib/policy.ts` to that environment (`pnpm seed`), starts the Compose PDP with the key, and runs `pnpm check:policy` against it.          |
| `merging.yaml` | `demo-merging`           | the pull request closes                              | If it merged, copies `pr-<number>` into `production` with `conflict_strategy: overwrite`, so the pull request's changes replace the objects they changed. Merged or not, then deletes `pr-<number>`.      |

### Use them in your repository

1. Put this folder at the root of your repository, as the original repository had it, and copy the three files into `.github/workflows/`. If the app sits in a subfolder instead, set `defaults.run.working-directory` in `run-pdp.yaml`, and point `node-version-file` and pnpm's `package_json_file` at the subfolder.
2. Create a project API key with write access to the Permit project and store it as the repository secret `PERMIT_PROJECT_API_KEY`.
3. Set the repository variable `PERMIT_PROJECT` to the project's key or ID. Set `PERMIT_API_URL` too if your Permit API is not `https://api.permit.io`.
4. The project needs an environment with the key `production`; `PRODUCTION_ENV` in `new-env.yaml` and `merging.yaml` names another.
5. Create the `permissions` label, and add it to the pull requests that change the policy.

`run-pdp.yaml` is where your own tests go: replace `pnpm check:policy` with them, and pass `PERMIT_PDP_URL` (http://localhost:7766) to your app.

Good to know:

- The project API key stays in the steps that call the Permit API. Later steps, which run the pull request's code, get only the environment's own key, which the runner masks in the logs. No step prints a key.
- `run-pdp.yaml` runs on pushes, so the first check runs on the first push after the label goes on.
- The copy into production adds and updates objects; an object the pull request deleted stays in production. With the API's default conflict strategy, `fail`, the copy stops with 409 at the first object production already has, and an environment copied from production has them all.
- Pull requests from forks get no secrets, so the workflows fail for them.

## Checks

Lint (oxlint, oxfmt, strict TypeScript) and test:

```
pnpm lint
pnpm test
```

`pnpm fix` applies the fixes both tools can make. The tests call every API route with the Permit SDK mocked, including denies and Permit failures, and check the requests setup builds.

## Tests

The visual test opens each tab in Chromium (Playwright, 1440×900) as each persona, and checks that the page shows what Permit allows: the plans a representative may open and change, the denies with their reasons, and the Change plan button only where the account opens. It fails on any browser console error, and on any failed request other than the denies it expects.

```
pnpm exec playwright install chromium
pnpm test:visual
```

It needs no Permit environment: it builds and starts the app against `e2e/mock-permit.ts`, which stands in for Permit's REST API, with the demo data from `lib/policy.ts`, and for the PDP, with the answers in `e2e/decisions.ts`. A question with no answer there fails the test. To run it against your own stack, with a real PDP and the demo in its starting state (run setup first), set the app's URL: `VISUAL_BASE_URL=http://localhost:3000 pnpm test:visual`. The test changes plans and assignments and puts them back.

CI runs these, the visual test, a dependency audit, the Docker build, and actionlint and zizmor on `github-actions/` on every push and pull request that changes this folder (`.github/workflows/pink-mobile.yaml`). Install the repository's prek hooks to run the same checks before each commit (see the [repository README](../README.md)).

## License

This folder is Apache-2.0 (see [LICENSE](LICENSE)); the rest of the repository is MIT.
