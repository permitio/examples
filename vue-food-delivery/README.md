# Vue food delivery

A food delivery app whose Vue frontend shows or hides each control based on what [Permit.io](https://www.permit.io) allows the current user, with [permit-fe-sdk](https://github.com/permitio/permit-fe-sdk) and [CASL](https://casl.js.org). Its Express server asks Permit again before every protected action, so hiding a button is never the only check. The Permit guide [Food Delivery System Example](https://docs.permit.io/modeling/food-delivery-system-example-using-nuxt#frontend-checks-in-a-separate-app) uses this app to show frontend checks.

Built with Vue 3, Vite, PrimeVue 4, Pinia, Tailwind CSS 4, `permit-fe-sdk` with CASL in the browser, and Express with the `permitio` SDK on the server, with a local Permit PDP in Docker Compose.

[![The Customer page as customer1: a cart with two Margherita pizzas, a Caesar salad and a tiramisu, the Order Now button, the menu below, and a sidebar listing which actions customer1 may and may not do](screenshots/customer-cart.png)](screenshots/customer-cart.png)

## What it shows

- **Frontend checks with permit-fe-sdk**: when the page loads, and whenever you switch users, the app asks the server once about every action and resource the UI uses. Components then read the stored answers with `permit.check(action, resource, {})`, without calling the server again, and show only the buttons and forms the user may use.
- **CASL**: the same answers become a CASL ability, which the sidebar uses to list what the current user may do.
- **Backend enforcement**: every API route runs a `checkPermission` middleware that asks Permit before the handler runs. A user who calls the API directly gets the same answer the UI implied.
- **RBAC**: four roles. Customers place orders, vendors manage meals and fulfill orders, riders deliver orders, and admins do all of it and assign riders.

## The personas

There is no sign-in. The sidebar's **Current User** switcher stands in for it: the app acts as the user you pick, and sends that user's key with every request. The setup service creates these users, each with one role in the `default` tenant:

| User        | Role     | May                                                    |
| ----------- | -------- | ------------------------------------------------------ |
| `customer1` | customer | read meals, place orders, read orders                  |
| `vendor1`   | vendor   | create, read and delete meals, read and fulfill orders |
| `rider1`    | rider    | read and deliver orders                                |
| `admin1`    | admin    | everything above, and assign riders to orders          |

The four pages (Customer, Rider, Vendor, Admin) are views, not access levels: open any page as any user and the page shows only what that user may do. A walk through:

1. As `customer1`, on the Customer page, add meals to the cart and press **Order Now**.
2. Switch to `rider1` on the same page: the cart is replaced by "rider1 may not place orders", and the sidebar shows `create Order` as denied.
3. As `vendor1`, on the Vendor page, press **Fulfill** on the order, and create a meal on the Meals tab.
4. As `admin1`, on the Admin page, assign `rider1` to the order.
5. As `rider1`, on the Rider page, press **Deliver**.

## Requirements

- Docker with Compose.
- A Permit.io environment made for this example, and its API key (Permit dashboard: **Settings > API Keys**). The setup service writes this example's policy and demo users into it, so don't use an environment you need for anything else.
- For dev mode: Node 24 (see `.nvmrc`) and pnpm (`corepack enable`).

## Run it with Docker Compose

1. `cp .env.example .env` and set `PERMIT_API_KEY` in `.env`.
2. `docker compose up --build`
3. Open http://localhost:3000.

Compose starts three services:

- **`pdp`**: Permit's policy decision point (`permitio/pdp-v2`), connected to your environment, on port 7766. The server sends every check to it.
- **`setup`**: creates the policy and the demo users in your environment through Permit's API (`setup/setup.ts`), then exits. It is safe to re-run: `docker compose run --rm setup`.
- **`app`**: the Express server, serving the API and the built Vue app, started once `setup` has finished and the PDP is healthy.

`APP_PORT` and `PDP_PORT` in `.env` change the host ports. To use a Permit backend running on this machine, set `PERMIT_API_URL=http://host.docker.internal:8000`.

Stop it with `docker compose down`. The app keeps its meals and orders in the `app-data` volume; `docker compose down -v` removes them, and the app starts again from the demo menu.

## Run it in dev mode

1. `cp .env.example .env` and set `PERMIT_API_KEY`. Leave `PERMIT_PDP_URL=http://localhost:7766`.
2. `corepack enable && pnpm install --frozen-lockfile`
3. Start only the PDP: `docker compose up -d pdp`
4. Create the policy and the demo users: `pnpm seed`
5. Start the server: `pnpm dev` (the API on http://localhost:3000/api, restarted on every change).
6. In another terminal, start the Vue app: `pnpm dev:web`, then open http://localhost:5173. Vite passes `/api` to the server.

In dev mode the server keeps its data in `.data/store.json`.

## How the frontend checks work

`src/stores/abilities.ts` creates the `permit-fe-sdk` client with a `backendUrl` and calls `loadLocalStateBulk()` once with every action and resource the UI checks: `create`, `read` and `delete` on `Meal`, and `create`, `read`, `fulfill`, `assign-rider` and `deliver` on `Order`. The SDK posts that list to the server's `POST /api/abilities?user=<key>` (`server/abilities.ts`), which asks the PDP about all of them in one `permit.bulkCheck()` call and answers `{ "permittedList": [...] }`, one boolean per check in the same order. That field name is what the SDK reads.

Components then read the stored answers with `permit.value.check(action, resource, {})`, which returns a boolean without calling the server. The `deliver` handler in `src/components/OrdersDisplay.vue` checks before it sends the request, and the same check hides the **Deliver** button:

```vue
<Button
  type="submit"
  label="Deliver"
  v-if="!order.deliveredTime && permit.check('deliver', 'Order', {})"
  @click="deliver(order.id)"
  :loading="isDelivering"
/>
```

The **Fulfill** button and the assign rider form in the same component follow this pattern with the `fulfill` and `assign-rider` actions; `src/components/ManageMeals.vue` and `src/views/CustomerView.vue` do the same for meals and the cart.

`permit-fe-sdk` keeps its answers in one module-wide state that Vue cannot track, so the store loads a new client for each user, one load at a time, and only then replaces the client it exposes. That replacement re-renders every component that checks. It also turns the answers into a CASL ability (`getCaslJson()` into `createMongoAbility()`), which the sidebar reads with `ability.can(action, resource)`.

**Frontend checks hide controls; they do not enforce.** `permit.check()` in the browser reads an answer the server already gave, and anyone can call the API directly. Keep the server check on every route.

## Where the server asks Permit

Each route in `server/meals.ts` and `server/orders.ts` runs `checkPermission(permit, action, resource)` (`server/permissions.ts`) before its handler. The middleware takes the user from the `user` header, asks the PDP with `permit.check(user, action, { type: resource, tenant: 'default' })`, and answers 403 on a deny. A failed call to the PDP answers 502 and is logged with what the server was asking. Each line that asks Permit carries a `// Permit check:` comment:

```
git grep -n "Permit check" server
```

| Route                              | Allowed for             | Check                                    |
| ---------------------------------- | ----------------------- | ---------------------------------------- |
| `GET /api/meals`                   | customer, vendor, admin | `read` on `Meal`                         |
| `POST /api/meals`                  | vendor, admin           | `create` on `Meal`                       |
| `DELETE /api/meal/:id`             | vendor, admin           | `delete` on `Meal`                       |
| `GET /api/orders`                  | every role              | `read` on `Order`                        |
| `POST /api/orders`                 | customer, admin         | `create` on `Order`                      |
| `POST /api/order/:id/fulfill`      | vendor, admin           | `fulfill` on `Order`                     |
| `POST /api/order/:id/assign-rider` | admin                   | `assign-rider` on `Order`                |
| `POST /api/order/:id/deliver`      | rider, admin            | `deliver` on `Order`                     |
| `POST /api/abilities?user=<key>`   | anyone                  | every check it is sent, in one bulk call |

The abilities endpoint answers for any user the request names, because the demo has no sign-in. In a real app, take the user from the session on every route, the abilities endpoint included.

## Following the RBAC blog post

The Permit blog post
[How to Implement Role-Based Access Control (RBAC) in Vue.js](https://www.permit.io/blog/how-to-implement-role-based-access-control-rbac-in-vuejs)
walks through this app before it had frontend checks: the same pages, roles, users and server
check, with each page's user hard-coded. That version is commit
[`fc76c14`](https://github.com/permitio/permit-vue-example/tree/fc76c14) of the original repo,
permitio/permit-vue-example. This folder adds permit-fe-sdk and CASL on top of it. What the post
shows, and where it is here:

| In the post                                                    | In this folder                                                                        |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `src/router/index.ts`, `src/components/AppMenu.vue`            | The same files                                                                        |
| `src/components/OrdersDisplay.vue`, buttons chosen by props    | The same file; buttons shown from Permit's answers                                    |
| The Express server in `backend/`, run on its own               | `server/`, which serves the API under `/api` and the built Vue app                    |
| `checkPermissions` in `backend/src/permissions.ts`, from paths | `checkPermission(permit, action, resource)` in `server/permissions.ts`, on each route |
| A denied request answers 401                                   | A denied request answers 403                                                          |
| Permit's cloud PDP and `PERMIT_TOKEN` in `backend/.env`        | A local PDP in Compose and `PERMIT_API_KEY` in `.env`                                 |
| Resources, roles and users created in the Permit UI            | Created by the `setup` service (`setup/policy.ts`)                                    |
| `Meal` has `update`                                            | No `update`: the app has no meal editing                                              |
| A user ID hard-coded in each view, such as `rider1`            | The sidebar's **Current User** switcher                                               |

The post's test, setting the Rider page's user to `customer1` and failing to deliver, works here
too: pick `customer1` on the Rider page. The **Deliver** button is gone, because the frontend
checks hide it. The server still refuses the call itself, which you can see by sending it
directly:

```sh
curl -i -X POST http://localhost:3000/api/order/1/deliver -H 'user: customer1'
```

It answers 403 with `You are not permitted to perform this action.`

## The policy

`setup/policy.ts` holds the policy as data, and `setup/setup.ts` writes it:

- **Resources**: `Meal` (`create`, `read`, `delete`) and `Order` (`create`, `read`, `fulfill`, `assign-rider`, `deliver`).
- **Roles**: `customer`, `vendor`, `rider` and `admin`, with the permissions in the personas table. Vendors fulfill orders and riders deliver them through these roles.
- **Users**: `customer1`, `vendor1`, `rider1` and `admin1`, each with its role in the `default` tenant.

## Data

The server keeps meals and orders in a JSON file (`server/store.ts`), standing in for a database, and starts with a demo menu from `vendor1`. Permit needs none of it: the policy is role-based, so Permit decides from the user's role alone. The store keeps the newest 30 meals and 50 orders. The server takes prices from the menu, not from the request, and an order holds meals from one vendor.

## Screenshots

Taken against a local Permit in a 1440×900 browser at 2× pixel density, following the walk through above, and cropped to the sidebar and the page. The sidebar lists what the current user may do.

`customer1` fills the cart on the Customer page:

![customer1's cart with four meals and the Order Now button](screenshots/customer-cart.png)

`customer1` sees the order, with no Fulfill, Deliver or Assign controls:

![customer1's orders](screenshots/customer-orders.png)

Switched to `rider1` on the same page, the cart is gone:

![rider1 on the Customer page](screenshots/rider-cannot-order.png)

`vendor1` on the Vendor page can fulfill the order, and nothing else:

![vendor1 on the Vendor page: a new order with only the Fulfill button](screenshots/vendor-orders.png)

`vendor1` creates and deletes meals:

![vendor1's meals](screenshots/vendor-meals.png)

`admin1` on the Admin page sees Deliver and the assign rider form (the order is fulfilled already):

![admin1 on the Admin page: a fulfilled order with no rider, showing Deliver, a Rider field and Assign](screenshots/admin-assign-rider.png)

`rider1` on the Rider page can deliver the order:

![rider1's orders](screenshots/rider-orders.png)

`rider1` may not read meals, so the Vendor page's Meals tab shows neither the menu nor the form:

![rider1 on the Vendor page's Meals tab](screenshots/rider-meals.png)

## Dependencies

The UI uses PrimeVue 4.5, the last MIT-licensed PrimeVue release. PrimeVue 5 ships under a commercial license that requires a license key.

`pnpm-workspace.yaml` overrides two transitive dependencies to versions that fix open advisories: `permit-fe-sdk`'s axios, and the `help-me` that `permitio` pulls in through `pino-pretty`.

## Checks

Lint (oxlint, oxfmt, strict TypeScript through `vue-tsc`) and test:

```
pnpm lint
pnpm test
```

`pnpm fix` applies the fixes both tools can make. Comments wrap at 100 columns: oxfmt rewraps JSDoc comments, and a local oxlint rule, `tools/comment-width.ts`, rewraps `//` comments.

The tests serve the API in-process and replace the `permitio` client with a fake that answers from the demo policy, so they need neither a PDP nor a Permit account. They cover every route's allow, deny and error paths, the abilities endpoint, the setup script, and the frontend's API client and abilities store.

### Browser tests

`e2e/smoke.spec.ts` drives the built app in Chromium (1440×900) with [Playwright](https://playwright.dev). It opens every page as every demo user and checks that the sidebar marks each action allowed or denied as the policy says, that each user sees the controls their role allows (Order Now, Fulfill, Deliver, the assign rider form, the meal form, Delete) and none of the others, and that the server answers 403 when a user calls a route their role does not allow. It walks one order from the cart to delivery, as the walk through above does. Any console error, uncaught exception or failed request in the browser fails the test.

The tests need no Permit account and no `.env`: Playwright builds the app and starts the server against `e2e/mock-pdp.ts`, a stand-in for the PDP that answers `/allowed` and `/allowed/bulk` from `e2e/pdp-decisions.ts`, the demo users' permissions as `setup/policy.ts` defines them (a unit test keeps the two in step). The setup service doesn't run, so nothing is written to Permit.

```
pnpm exec playwright install chromium   # once
pnpm test:e2e
```

On a failure, Playwright keeps a screenshot and a trace in `test-results/`; open a trace with `pnpm exec playwright show-trace <trace.zip>`.

CI runs the unit tests, the browser tests, a dependency audit and the Docker build on every push and pull request that changes this folder (`.github/workflows/vue-food-delivery.yaml`). Install the repository's prek hooks to run the same checks before each commit (see the [repository README](../README.md)).
