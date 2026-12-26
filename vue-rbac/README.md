# Vue RBAC

A food delivery app with four roles (customer, vendor, rider and admin), where an Express backend asks [Permit.io](https://www.permit.io) before every request the Vue frontend sends. It is the finished code of the Permit blog post [How to Implement Role-Based Access Control (RBAC) in Vue.js](https://www.permit.io/blog/how-to-implement-role-based-access-control-rbac-in-vuejs).

Built with Vue 3, Vite, PrimeVue 4, Pinia, Tailwind CSS 4, and Express with the `permitio` SDK, with a local Permit PDP in Docker Compose.

[![The Customer page acting as customer1: a cart with two Margherita pizzas, a Pepperoni pizza and Garlic bread, the Order Now button, and the menu below](screenshots/customer-cart.png)](screenshots/customer-cart.png)

## What it shows

- **RBAC in one middleware**: `backend/src/permissions.ts` reads the user, the action and the resource from each API request and asks Permit with `permit.check(user, action, resource)`. A deny answers 403 before the route's handler runs.
- **A page per role**: the Customer, Vendor, Rider and Admin pages each show the controls of one role, as the post builds them. The frontend checks nothing; the backend decides.
- **Acting as**: each page starts as the demo user of its role. Pick another user in the **Acting as** list and press a button the page shows, and Permit denies the request.

This folder follows the post: no frontend checks. [vue-food-delivery](../vue-food-delivery) is the same app with frontend checks added (the UI Permissions SDK, `permit-fe-sdk`, and CASL), and [vue-firebase-abac-rebac](../vue-firebase-abac-rebac) adds Firebase sign-in, ABAC and ReBAC.

## The personas

The setup service creates these users, each with one role in the `default` tenant:

| User        | Role     | May                                                            |
| ----------- | -------- | -------------------------------------------------------------- |
| `customer1` | customer | read meals, place orders, read orders                          |
| `vendor1`   | vendor   | create, read, update and delete meals, read and fulfill orders |
| `rider1`    | rider    | read meals, read and deliver orders                            |
| `admin1`    | admin    | everything above, and assign riders to orders                  |

A walk through:

1. On the Customer page (acting as `customer1`), add meals to the cart and press **Order Now**.
2. On the Vendor page (`vendor1`), press **Fulfill** on the order, and create or delete a meal on the Meals tab.
3. On the Admin page (`admin1`), type `rider1` in the **Rider** field of the order and press **Assign**.
4. On the Rider page (`rider1`), press **Deliver**.
5. Still on the Rider page, switch **Acting as** to `customer1` and press **Deliver** on another order: the backend answers 403, and the page shows "You are not permitted to perform this action."

## Requirements

- Docker with Compose.
- A Permit.io environment made for this example, and its API key (Permit dashboard: **Settings > API Keys**). The setup service writes this example's policy and demo users into it, so don't use an environment you need for anything else.
- For dev mode: Node 24 (see `.nvmrc`) and pnpm (`corepack enable`).

## Run it with Docker Compose

1. `cp .env.example .env` and set `PERMIT_API_KEY` in `.env`.
2. `docker compose up --build`
3. Open http://localhost:3000.

Compose starts three services:

- **`pdp`**: Permit's policy decision point (`permitio/pdp-v2`), connected to your environment, on port 7766. The backend sends every check to it.
- **`setup`**: creates the policy and the demo users in your environment through Permit's API (`setup/setup.ts`), then exits. It is safe to re-run: `docker compose run --rm setup`.
- **`app`**: the Express backend, serving the API and the built Vue app, started once `setup` has finished and the PDP is healthy.

`APP_PORT` and `PDP_PORT` in `.env` change the host ports. To use a Permit backend running on this machine, set `PERMIT_API_URL=http://host.docker.internal:8000`.

Stop it with `docker compose down`. The app keeps its meals and orders in the `app-data` volume; `docker compose down -v` removes them, and the app starts again from the demo menu.

## Run it in dev mode

1. `cp .env.example .env` and set `PERMIT_API_KEY`. Leave `PERMIT_PDP_URL=http://localhost:7766`.
2. `corepack enable && pnpm install --frozen-lockfile`
3. Start only the PDP: `docker compose up -d pdp`
4. Create the policy and the demo users: `pnpm seed`
5. Start the backend: `pnpm dev` (the API on http://localhost:3000/api, restarted on every change).
6. In another terminal, start the Vue app: `pnpm dev:web`, then open http://localhost:5173. Vite passes `/api` to the backend.

In dev mode the backend keeps its data in `.data/store.json`.

## How the backend asks Permit

`backend/src/app.ts` runs one middleware, `checkPermissions(permit)`, in front of every API route. It takes the user from the `user` header, which the frontend sets to the page's **Acting as** user, and maps the request to an action and a resource:

| Route                              | Action and resource       | Allowed for     |
| ---------------------------------- | ------------------------- | --------------- |
| `GET /api/meals`                   | `read` on `Meal`          | every role      |
| `POST /api/meals`                  | `create` on `Meal`        | vendor, admin   |
| `DELETE /api/meal/:id`             | `delete` on `Meal`        | vendor, admin   |
| `GET /api/orders`                  | `read` on `Order`         | every role      |
| `POST /api/orders`                 | `create` on `Order`       | customer, admin |
| `POST /api/order/:id/fulfill`      | `fulfill` on `Order`      | vendor, admin   |
| `POST /api/order/:id/assign-rider` | `assign-rider` on `Order` | admin           |
| `POST /api/order/:id/deliver`      | `deliver` on `Order`      | rider, admin    |

Then it asks the PDP:

```ts
// Permit check: may this user do `action` on `resource`, given their role in the tenant?
return await permit.check(user, action, { type: resource, tenant: TENANT });
```

A deny answers 403 with "You are not permitted to perform this action." A failed call to the PDP answers 502 and is logged with what the backend was asking. A path that is no API route gets no check and answers 404.

The `user` header stands in for sign-in. In a real app, take the user from the session; [vue-firebase-abac-rebac](../vue-firebase-abac-rebac) does that with Firebase ID tokens.

## The policy

`setup/policy.ts` holds the policy as data, and `setup/setup.ts` writes it:

- **Resources**: `Meal` (`create`, `read`, `update`, `delete`) and `Order` (`create`, `read`, `fulfill`, `assign-rider`, `deliver`). The app never updates a meal; `update` is there because the post creates it.
- **Roles**: `customer`, `vendor`, `rider` and `admin`, with the permissions in the personas table.
- **Users**: `customer1`, `vendor1`, `rider1` and `admin1`, each with its role in the `default` tenant.

## Data

The backend keeps meals and orders in a JSON file (`backend/src/store.ts`), standing in for a database, and starts with a demo menu from `vendor1`. Permit needs none of it: the policy is role-based, so Permit decides from the user's role alone. The store keeps the newest 30 meals and 50 orders. The backend takes prices from the menu, not from the request, and an order holds meals from one vendor.

## Screenshots

Taken against a local Permit in a 1440×900 browser at 2× pixel density, following the walk through above.

`customer1` sees the order on the Customer page's Orders tab:

![customer1's orders: the new order, its meals and total, and no buttons](screenshots/customer-orders.png)

`vendor1` on the Vendor page, with **Fulfill** on each open order:

![vendor1 on the Vendor page: two orders, each with a Fulfill button](screenshots/vendor-orders.png)

`admin1` on the Admin page types `rider1` into the fulfilled order's **Rider** field:

![admin1 on the Admin page: Fulfill and Deliver on the new order, and the fulfilled order with rider1 in its Rider field next to Assign](screenshots/admin-assign-rider.png)

`rider1` delivers the order:

![rider1 on the Rider page with the Order Delivered message](screenshots/rider-delivered.png)

On the Rider page acting as `customer1`, Permit denies **Deliver**:

![The Rider page acting as customer1, with the error message You are not permitted to perform this action](screenshots/rider-page-as-customer-denied.png)

The policy in the Permit console:

![The Permit policy editor: Admin, Customer, Rider and Vendor against the actions on Meal and Order](screenshots/permit-policy.png)

The demo users and their roles:

![The Permit directory: customer1, rider1, vendor1 and admin1 with their roles](screenshots/permit-directory.png)

## Dependencies

The UI uses PrimeVue 4.5, the last MIT-licensed PrimeVue release. PrimeVue 5 ships under a commercial license that requires a license key.

`pnpm-workspace.yaml` overrides one transitive dependency to a version that fixes an open advisory: the `help-me` that `permitio` pulls in through `pino-pretty`.

## Checks

Lint (oxlint, oxfmt, strict TypeScript through `vue-tsc`) and test:

```
pnpm lint
pnpm test
```

`pnpm fix` applies the fixes both tools can make. Comments wrap at 100 columns: oxfmt rewraps JSDoc comments, and a local oxlint rule, `tools/comment-width.ts`, rewraps `//` comments.

The tests serve the API in-process and replace the `permitio` client with a fake that answers from the demo policy, so they need neither a PDP nor a Permit account. They cover the route-to-permission mapping, every route's allow, deny and error paths, the setup script, and the frontend's API client.

### Browser tests

`e2e/smoke.spec.ts` drives the built app in Chromium (1440×900) with [Playwright](https://playwright.dev). It walks one order from the cart to delivery, as the walk through above does, then switches **Acting as** to a user whose role does not allow the page's action and checks that the page shows Permit's denial, and that the API answers 403 when called directly. Any console error, uncaught exception or failed request in the browser fails the test, except the 403s the deny tests expect.

The tests need no Permit account and no `.env`: Playwright builds the app and starts the backend against `e2e/mock-pdp.ts`, a stand-in for the PDP that answers `/allowed` from `e2e/pdp-decisions.ts`, the demo users' permissions as `setup/policy.ts` defines them (a unit test keeps the two in step). The setup service doesn't run, so nothing is written to Permit.

```
pnpm exec playwright install chromium   # once
pnpm test:e2e
```

On a failure, Playwright keeps a screenshot and a trace in `test-results/`; open a trace with `pnpm exec playwright show-trace <trace.zip>`.

CI runs the unit tests, the browser tests, a dependency audit and the Docker build on every push and pull request that changes this folder (`.github/workflows/vue-rbac.yaml`). Install the repository's prek hooks to run the same checks before each commit (see the [repository README](../README.md)).

## Origin and credits

This example comes from the `rbac` branch (commit `fc76c14`) of [permitio/permit-vue-example](https://github.com/permitio/permit-vue-example), written by [Obum](https://github.com/obumnwabude). The blog post is by [Gabriel Manor](https://github.com/gemanor).

Changes from the original:

- Upgraded to Vue 3.5, Vite 8, PrimeVue 4.5, Tailwind CSS 4, Express 5 and `permitio` 3.1, with strict TypeScript, pnpm and exact versions. The backend is TypeScript run by Node 24, in the same package as the app, under `backend/src/`.
- The backend asks a local PDP from Docker Compose instead of Permit's public cloud PDP, and reads `PERMIT_API_KEY` from the root `.env` instead of `PERMIT_TOKEN` from `backend/.env`.
- The middleware answers 403 instead of 401 on a deny, 502 when the PDP can't be reached, and 404 on unknown paths (the original called `next()` and then still asked Permit with no action). It maps each route exactly, so `/meals` and `/mealsx` no longer share a check.
- An **Acting as** list on each page replaces editing the hard-coded user ID in the page's code.
- The backend takes prices from the menu and the vendor from the meal, instead of trusting the request.
- Docker Compose, a setup script that creates the policy and users, tests, and CI.
