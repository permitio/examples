# Vue, Firebase, ABAC and ReBAC

A food delivery app where users sign in with Firebase, and an Express backend asks [Permit.io](https://www.permit.io) before every request: by role (RBAC), by the order's cost and the rider's rides (ABAC), and by who sells the order (ReBAC). It is the finished code of the Permit blog post [Implementing Authentication and Authorization in Vue](https://www.permit.io/blog/implementing-authentication-and-authorization-in-vue).

Built with Vue 3, Vite, PrimeVue 4, Pinia, Tailwind CSS 4, Firebase Authentication, and Express with `firebase-admin` and the `permitio` SDK, with a local Permit PDP and the Firebase Auth emulator in Docker Compose. No Firebase project or key is needed to run it.

[![The Orders tab of customer1: an order of 520 with free delivery, an order of 280 with a delivery fee of 50, and the message Free delivery](screenshots/customer-free-delivery.png)](screenshots/customer-free-delivery.png)

## What it shows

- **Authentication with Firebase**: the Vue app signs in with Google through Firebase Auth and sends the user's ID token with every API request. The backend verifies it with `firebase-admin` and takes the user's uid from it, which is the user's key in Permit.
- **RBAC**: reading meals and orders, placing orders, managing meals and assigning riders depend on the user's role.
- **ABAC**: an order of 500 or more gets free delivery, and only a rider with 500 or more rides may deliver it. The backend sends the order's cost and the rider's rides with the check, and Permit's condition sets decide.
- **ReBAC**: when a customer places an order, the backend registers it in Permit and gives the meals' vendor the `Vendor` role on that order. Only that vendor (or an admin) may fulfill it.

The Firebase Auth emulator stands in for Firebase: its sign-in window lists the demo users, and it issues ID tokens the backend verifies as it would real ones. [Use a real Firebase project](#use-a-real-firebase-project) instead by setting a few values.

[vue-rbac](../vue-rbac) is the same app with roles only, as the RBAC post builds it, and [vue-food-delivery](../vue-food-delivery) adds frontend checks with the UI Permissions SDK (`permit-fe-sdk`) and CASL.

## The personas

The setup service creates these users in Permit, each with one role in the `default` tenant, and the emulator holds them as Google accounts with the same uids:

| User        | Name           | Role     | Rides | May                                                                |
| ----------- | -------------- | -------- | ----- | ------------------------------------------------------------------ |
| `customer1` | Ada Customer   | customer |       | read meals and orders, place orders, get free delivery from 500    |
| `vendor1`   | Pizza Vendor   | vendor   |       | manage meals, read orders, fulfill orders of its own meals         |
| `vendor2`   | Grill Vendor   | vendor   |       | the same, for its own meals                                        |
| `rider1`    | New Rider      | rider    | 120   | read meals and orders, deliver orders under 500                    |
| `rider2`    | Seasoned Rider | rider    | 650   | the same, and deliver free-delivery orders (500 or more rides)     |
| `admin1`    | Site Admin     | admin    |       | everything: place, fulfill, assign riders to and deliver any order |

`vendor1` sells the pizzas and garlic bread, `vendor2` the mixed grill and grilled corn. A rider's rides start at the number above and grow by one with each delivery.

A walk through (each step signs in as another user: **Sign out**, then **Sign in with Google** and pick the user):

1. As `customer1`, on the Customer page, order two Margherita pizzas and Garlic bread (280): delivery costs 50. Then order a Party pizza box (520): delivery is free.
2. As `vendor2`, on the Vendor page, press **Fulfill** on the Party pizza box order: Permit denies it, because `vendor1` is that order's vendor.
3. As `vendor1`, fulfill both orders.
4. As `admin1`, on the Admin page, type `rider1` in the **Rider** field of the first order and press **Assign**.
5. As `rider1`, on the Rider page, deliver the first order. Then press **Deliver** on the free-delivery order: Permit denies it, because `rider1` has fewer than 500 rides.
6. As `rider2`, deliver the free-delivery order.

## Requirements

- Docker with Compose.
- A Permit.io environment made for this example, and its API key (Permit dashboard: **Settings > API Keys**). The setup service writes this example's policy and demo users into it, so don't use an environment you need for anything else.
- For dev mode: Node 24 (see `.nvmrc`) and pnpm (`corepack enable`).

## Run it with Docker Compose

1. `cp .env.example .env` and set `PERMIT_API_KEY` in `.env`.
2. `docker compose up --build`
3. Open http://localhost:3000 and press **Sign in with Google**. The emulator's window lists the demo users; pick one.

Compose starts four services:

- **`pdp`**: Permit's policy decision point (`permitio/pdp-v2`), connected to your environment, on port 7766. The backend sends every check to it. It evaluates the ABAC and ReBAC rules too.
- **`emulator`**: the Firebase Auth emulator (`emulator/`) with the demo users, on port 9099. The browser signs in to it, and the backend verifies its ID tokens.
- **`setup`**: creates the policy and the demo users in your environment through Permit's API (`setup/setup.ts`), then exits. It is safe to re-run: `docker compose run --rm setup`.
- **`app`**: the Express backend, serving the API and the built Vue app, started once `setup` has finished and the PDP and the emulator are healthy.

`APP_PORT`, `PDP_PORT` and `EMULATOR_PORT` in `.env` change the host ports. To use a Permit backend running on this machine, set `PERMIT_API_URL=http://host.docker.internal:8000`.

Stop it with `docker compose down`. The app keeps its meals, orders and riders' rides in the `app-data` volume; `docker compose down -v` removes them, and the app starts again from the demo menu. Orders it registered in Permit stay there; a new order with the same number replaces the old one.

## Run it in dev mode

1. `cp .env.example .env` and set `PERMIT_API_KEY`. Leave `PERMIT_PDP_URL`, `FIREBASE_PROJECT_ID` and `FIREBASE_AUTH_EMULATOR_HOST` as they are.
2. `corepack enable && pnpm install --frozen-lockfile && pnpm --dir emulator install --frozen-lockfile`
3. Start the PDP: `docker compose up -d pdp`
4. Create the policy and the demo users: `pnpm seed`
5. Start the Auth emulator: `pnpm --dir emulator start` (on port 9099).
6. In another terminal, start the backend: `pnpm dev` (the API on http://localhost:3000/api, restarted on every change).
7. In a third terminal, start the Vue app: `pnpm dev:web`, then open http://localhost:5173. Vite passes `/api` to the backend.

In dev mode the backend keeps its data in `.data/store.json`.

## Use a real Firebase project

The post creates a Firebase project with Google sign-in. To use one in dev mode instead of the emulator:

1. In the [Firebase console](https://console.firebase.google.com), create a project, turn on **Authentication > Sign-in method > Google**, and add a web app. Add `localhost` to **Authentication > Settings > Authorized domains** if it isn't there.
2. In `.env`, set `FIREBASE_PROJECT_ID` to the project's ID and delete the `FIREBASE_AUTH_EMULATOR_HOST` line. Fill in the `VITE_FIREBASE_*` values from the web app's config, and set `VITE_FIREBASE_AUTH_EMULATOR_URL=` (empty) so the Vue app signs in to Firebase itself.
3. Real users have Firebase uids, not the demo ones. Sign in once and read your uid under your name in the menu. Then, in the Permit dashboard, create a user with that uid as its key and give it a role. The backend counts riders' rides itself and sends them with each delivery check, so a new rider starts at 0.

The backend needs only the project ID to verify ID tokens; it needs no service account. Never set `FIREBASE_AUTH_EMULATOR_HOST` in production: with it set, `firebase-admin` accepts the emulator's unsigned tokens.

## How it works

### Sign-in

`src/stores/auth.ts` signs in with `signInWithPopup` and a `GoogleAuthProvider`, and connects to the emulator when `VITE_FIREBASE_AUTH_EMULATOR_URL` is set (Docker Compose and the default dev settings do). The router sends a signed-out visitor to the sign-in page. `src/lib/request.ts` adds `Authorization: Bearer <ID token>` to every API request.

On the backend, `backend/src/middleware/authentication.ts` runs in front of every API route. It verifies the token with `firebase-admin`'s `verifyIdToken`, and keeps the uid for the permission checks. A missing or invalid token answers 401.

### The permission checks

Each route runs the checks it needs, as Express middleware under `backend/src/middleware/permissions/`:

| Route                              | Check                                                                           | Kind  |
| ---------------------------------- | ------------------------------------------------------------------------------- | ----- |
| `GET /api/meals`                   | `read` on `Meal`                                                                | RBAC  |
| `POST /api/meals`                  | `create` on `Meal`                                                              | RBAC  |
| `DELETE /api/meal/:id`             | `delete` on `Meal`                                                              | RBAC  |
| `GET /api/orders`                  | `read` on `Order`                                                               | RBAC  |
| `POST /api/orders`                 | `create` on `Order`, then `create-with-free-delivery` on an `Order` with `cost` | ABAC  |
| `POST /api/order/:id/fulfill`      | `fulfill` on the order `Order:<id>`                                             | ReBAC |
| `POST /api/order/:id/assign-rider` | `assign-rider` on `Order`                                                       | RBAC  |
| `POST /api/order/:id/deliver`      | `deliver` on an `Order` with `cost`, by a user with `number_of_rides`           | ABAC  |

Free delivery is not a permission the customer needs: `issue-free-delivery.ts` waives the fee when Permit allows it, and charges 50 when it doesn't.

```ts
// Permit check: the order's cost goes with the check, and the free_delivery_orders resource
// set matches orders that cost 500 or more.
const canHaveFreeDelivery = await isAllowed(permit, uidOf(res), 'create-with-free-delivery', {
  type: 'Order',
  tenant: TENANT,
  attributes: { cost: order.totalPrice },
});
```

`check-rider-eligibility.ts` sends the rider's rides, which the backend counts, as a user attribute:

```ts
// Permit check: the user's rides and the order's cost go with the check, for the
// eligible_riders user set and the order resource sets.
const canDeliver = await isAllowed(
  permit,
  { key: uid, attributes: { number_of_rides: rides } },
  'deliver',
  { type: 'Order', tenant: TENANT, attributes: { cost: order.totalPrice } },
);
```

`check-fulfilling-vendor.ts` asks about the order itself, by its key, so Permit looks at the user's roles on that order:

```ts
// Permit check: the order's key names the instance, and the vendor's instance role on it
// grants `fulfill`.
const canFulfill = await isAllowed(permit, { key: uidOf(res) }, 'fulfill', {
  type: 'Order',
  key: String(order.id),
  tenant: TENANT,
});
```

For that role to exist, `backend/src/orders.ts` registers each new order in Permit as an `Order` instance and assigns its vendor `Vendor` on it (`syncOrder`), before it answers. Permit's PDP receives the assignment within a second.

A deny answers 403 with a message saying why. A failed call to Permit answers 502 and is logged with what the backend was asking.

## The policy

`setup/policy.ts` holds the policy as data, and `setup/setup.ts` writes it:

- **Resources**: `Meal` (`create`, `read`, `update`, `delete`) and `Order` (`create`, `read`, `fulfill`, `assign-rider`, `deliver`, `create-with-free-delivery`), with the attribute `cost` (number) on `Order`. The app never updates a meal; `update` is there because the posts create it.
- **User attribute**: `number_of_rides` (number).
- **Roles**: `customer` (read meals and orders, create orders), `vendor` (manage meals, read orders), `rider` (read meals and orders) and `admin` (everything, including `fulfill` and `deliver` on any order).
- **Resource role** `Order#Vendor`: `read` and `fulfill` on the order it is assigned on.
- **Condition sets**: the resource sets `free_delivery_orders` (`cost` 500 or more) and `paid_delivery_orders` (`cost` under 500), and the user set `eligible_riders` (`number_of_rides` 500 or more).
- **Condition set rules**: `customer` and `admin` may `create-with-free-delivery` on `free_delivery_orders`; `rider` may `deliver` on `paid_delivery_orders`; `eligible_riders` may `deliver` on `free_delivery_orders`.
- **Users**: the six personas, keyed by their Firebase uids, each with its role in the `default` tenant.

## Data

The backend keeps meals, orders and riders' rides in a JSON file (`backend/src/store.ts`), standing in for a database. It starts with a demo menu from `vendor1` and `vendor2`, and with `rider1` at 120 rides and `rider2` at 650. The store keeps the newest 30 meals and 50 orders, and deletes the dropped orders' instances in Permit. The backend takes prices from the menu, not from the request, and an order holds meals from one vendor.

## Screenshots

Taken against a local Permit in a 1440×900 browser at 2× pixel density, following the walk through above.

The sign-in page:

![The sign-in page with the Sign in with Google button and a note about the emulator's demo users](screenshots/sign-in.png)

`customer1` with a Party pizza box of 520 in the cart, before ordering it:

![customer1's cart: a Party pizza box of 520, a note that delivery is free from 500, and the menu](screenshots/customer-cart.png)

`vendor2` presses **Fulfill** on `vendor1`'s order, and Permit denies it (ReBAC):

![vendor2 on the Vendor page with the error Only the vendor of order 2's meals may fulfill it](screenshots/vendor2-fulfill-denied.png)

`vendor1` sees **Fulfill** on both orders:

![vendor1 on the Vendor page: both orders, each with a Fulfill button](screenshots/vendor1-orders.png)

`rider1`, with 120 rides, may not deliver the free-delivery order (ABAC):

![rider1 on the Rider page with the error Only riders with 500 or more rides may deliver a free-delivery order. You have 120](screenshots/rider1-deliver-denied.png)

`rider2`, with 650 rides, delivers it:

![rider2 on the Rider page with the Order Delivered message](screenshots/rider2-delivered.png)

The policy in the Permit console:

![The Permit policy editor: Admin, Customer, Rider, Vendor and Order#Vendor against the actions on Meal and Order](screenshots/permit-policy.png)

The condition sets:

![The ABAC Rules tab: the user set Riders with 500 or more rides, and the resource sets Orders under 500 and Orders of 500 or more](screenshots/permit-abac-rules.png)

The resources, with `Order`'s `cost` attribute and `Vendor` role:

![The Resources tab with Meal and Order](screenshots/permit-resources.png)

The demo users with their roles, and `vendor1` with the `Vendor` role on orders 1 and 2:

![The Permit directory: the six demo users with their roles, and vendor1 with Order:1#Vendor and Order:2#Vendor](screenshots/permit-directory.png)

## Dependencies

The UI uses PrimeVue 4.5, the last MIT-licensed PrimeVue release. PrimeVue 5 ships under a commercial license that requires a license key.

`pnpm-workspace.yaml` overrides two transitive dependencies to versions that fix open advisories: the `help-me` that `permitio` pulls in through `pino-pretty`, and the `@grpc/grpc-js` that `firebase` pulls in through Firestore (the app uses only Firebase Auth). `emulator/` is a package of its own, with `firebase-tools`, so the app's dependencies don't carry the CLI; its `pnpm-workspace.yaml` overrides five of the CLI's transitive dependencies for the same reason.

## Checks

Lint (oxlint, oxfmt, strict TypeScript through `vue-tsc`) and test:

```
pnpm lint
pnpm test
```

`pnpm fix` applies the fixes both tools can make. Comments wrap at 100 columns: oxfmt rewraps JSDoc comments, and a local oxlint rule, `tools/comment-width.ts`, rewraps `//` comments.

The tests serve the API in-process with fakes for Firebase and Permit: the Permit fake (`test/fake-permit.ts`) answers from `e2e/permit-model.ts`, a model of the policy that evaluates the roles, the condition sets and the order's instance roles. They need neither a PDP, a Permit account nor the emulator. They cover sign-in, every route's allow, deny and error paths, the instance sync, the setup script, the emulator's seed, and the frontend's API client.

### Browser tests

`e2e/smoke.spec.ts` drives the built app in Chromium (1440×900) with [Playwright](https://playwright.dev). It signs in through the emulator's window as each demo user and follows the walk through above, checking each allow and each deny on the page, and that the API answers 401 without a valid token. Any console error, uncaught exception or failed request in the browser fails the test, except the 403s the deny tests expect.

The tests need no Permit account and no `.env`: Playwright starts the Auth emulator (`emulator/firebase.e2e.json`, on port 23099), `e2e/fake-permit.ts` (a stand-in for the PDP and Permit's API, answering from the same policy model), and the built app. The setup service doesn't run, so nothing is written to Permit.

```
pnpm --dir emulator install --frozen-lockfile   # once
pnpm exec playwright install chromium           # once
pnpm test:e2e
```

On a failure, Playwright keeps a screenshot and a trace in `test-results/`; open a trace with `pnpm exec playwright show-trace <trace.zip>`.

CI runs the unit tests, the browser tests, dependency audits of both packages and the Docker builds on every push and pull request that changes this folder (`.github/workflows/vue-firebase-abac-rebac.yaml`). Install the repository's prek hooks to run the same checks before each commit (see the [repository README](../README.md)).

## Origin and credits

This example comes from the `firebase-abac-rebac` branch (commit `18348ec`) of [permitio/permit-vue-example](https://github.com/permitio/permit-vue-example), written by [Obum](https://github.com/obumnwabude). The blog post is by [Gabriel Manor](https://github.com/gemanor).

Changes from the original:

- Upgraded to Vue 3.5, Vite 8, PrimeVue 4.5, Tailwind CSS 4, Express 5, Firebase 13, `firebase-admin` 14 and `permitio` 3.1, with strict TypeScript, pnpm and exact versions. The backend is TypeScript run by Node 24, in the same package as the app, under `backend/src/`.
- Runs against the Firebase Auth emulator by default, so it needs no Firebase project, config or key. The backend verifies tokens with the project ID alone, with no service account.
- The backend asks a local PDP from Docker Compose, and reads `PERMIT_API_KEY` from the root `.env` instead of `PERMIT_TOKEN` from `backend/.env`.
- The backend registers each new order in Permit and assigns its vendor, instead of creating the order instance and its role assignment by hand in the Permit dashboard.
- Riders' rides come from the backend's store and grow with each delivery, instead of a fixed 505 in the code. There are two riders and two vendors, so the walk through shows a deny and an allow for each rule.
- A deny answers 403 instead of 401, with the reason, and a failed call to Permit answers 502.
- The backend takes prices from the menu and the vendor from the meal, instead of trusting the request.
- Docker Compose, a setup script that creates the policy and users, tests, and CI.
