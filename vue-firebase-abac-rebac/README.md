# Vue + Firebase food delivery with ABAC and ReBAC

A food delivery app with Firebase Authentication in a Vue frontend and authorization by [Permit.io](https://www.permit.io) in an Express backend. Customers order meals, vendors fulfill the orders of their own meals, riders deliver them and admins run it all. Every API call carries the user's Firebase ID token; the backend verifies it and asks Permit before each action, with three models:

- **RBAC**: each role's permissions (customers order, vendors manage meals, admins assign riders).
- **ABAC**: an order of 500 or more gets free delivery, and only a rider with 500 rides or more may deliver one.
- **ReBAC**: a vendor may fulfill only the orders of their own meals.

It is the app of the Permit blog post [Implementing Authentication and Authorization in Vue](https://www.permit.io/blog/implementing-authentication-and-authorization-in-vue), by [Obum](https://github.com/obumnwabude). It runs with no Google account: Docker Compose starts the Firebase Auth Emulator, a local Permit PDP, and a setup service that writes the whole policy to your Permit environment.

Built with Vue 3, Vite, PrimeVue 4, Pinia, Tailwind CSS 4 and the Firebase JS SDK in the browser, and Express 5 with `firebase-admin` and the `permitio` SDK in the backend.

[![Cora Customer's orders: an order of 630 with the delivery fee FREE, and an order of 120 that pays 50 for delivery, under a toast that says Order Placed with Free Delivery](screenshots/free-delivery.png)](screenshots/free-delivery.png)

## The demo users

Setup creates these users in Permit and in the Auth Emulator, each with one role in the `default` tenant. The sign-in page lists them; the password of all of them is `food-delivery-demo`.

| User          | Firebase uid | Role     | Rides | May                                                                         |
| ------------- | ------------ | -------- | ----- | --------------------------------------------------------------------------- |
| Cora Customer | `customer1`  | customer |       | read meals, place orders (free delivery from 500), read orders              |
| Pizza Palace  | `vendor1`    | vendor   |       | create, read and delete meals, read orders, fulfill the orders of its meals |
| Sushi Spot    | `vendor2`    | vendor   |       | the same, for its own meals                                                 |
| Rita Rider    | `rider1`     | rider    | 620   | read orders, deliver any order                                              |
| Ravi Rider    | `rider2`     | rider    | 40    | read orders, deliver orders under 500                                       |
| Ada Admin     | `admin1`     | admin    |       | everything, assign riders, free delivery from 500                           |

Someone who signs in with Google (with a real Firebase project) gets the customer role on their first sign-in.

A walk through:

1. As Cora Customer, order a Margherita pizza (120): the order pays 50 for delivery. Then order two Salmon rolls and a Sushi platter (630): delivery is free.
2. As Pizza Palace, on the Vendor page, press **Fulfill** on the Sushi Spot order: denied. Press it on the pizza order: fulfilled.
3. As Ravi Rider (40 rides), press **Deliver** on the 630 order: denied. Deliver the pizza order instead; his rides go up by one.
4. As Rita Rider (620 rides), deliver the 630 order.
5. As Ada Admin, assign a rider to an order.

Every page shows its buttons to everyone; the backend decides. A denied action shows the reason in a toast.

## Requirements

- Docker with Compose.
- A Permit.io environment made for this example, and its API key (Permit dashboard: **Settings > API Keys**). The setup service writes this example's policy and demo users into it, so don't use an environment you need for anything else.
- For dev mode: Node 24 (see `.nvmrc`) and pnpm (`corepack enable`).

## Run it with Docker Compose and the Auth Emulator

1. `cp .env.example .env` and set `PERMIT_API_KEY` in `.env`.
2. `docker compose up --build`
3. Open http://localhost:3000 and pick a demo user.

Compose starts four services:

- **`pdp`**: Permit's policy decision point (`permitio/pdp-v2`), connected to your environment, on port 7766. The backend sends every check to it.
- **`auth`**: the [Firebase Auth Emulator](https://firebase.google.com/docs/emulator-suite/connect_auth) (`emulator/`), on port 9099. The browser signs in against it, and the backend verifies its ID tokens. It needs no Google account and keeps nothing between runs.
- **`setup`**: writes the policy and the demo users to your Permit environment, and the demo users to the emulator (`setup/setup.ts`), then exits. It is safe to re-run: `docker compose run --rm setup`.
- **`app`**: the Express backend, serving the API and the built Vue app, started once `setup` has finished and the PDP is healthy.

`APP_PORT`, `PDP_PORT` and `AUTH_PORT` in `.env` change the host ports. To use a Permit backend running on this machine, set `PERMIT_API_URL=http://host.docker.internal:8000`.

Stop it with `docker compose down`. The app keeps its meals, orders and riders' rides in the `app-data` volume; `docker compose down -v` removes them.

## Use a real Firebase project

1. In the [Firebase console](https://console.firebase.google.com), create a project, add a web app, and turn on **Authentication > Sign-in method > Google**. Add the host you open the app on (`localhost` is there already) under **Authentication > Settings > Authorized domains**.
2. In `.env`, set `FIREBASE_PROJECT_ID` and the web app's config (**Project settings > Your apps**): `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID` (the same project ID) and `VITE_FIREBASE_APP_ID`. These are the public values of a Firebase web app, not secrets.
3. `docker compose -f docker-compose.yml -f docker-compose.firebase.yml up --build`

`docker-compose.firebase.yml` drops the emulator and builds the Vue app with your config. Sign in with Google: your first sign-in makes you a customer. Give yourself another role in the Permit dashboard (**Directory**, in the `default` tenant), then sign out and in again.

The backend only verifies ID tokens, and that needs nothing but the project ID: `firebase-admin` checks each token's signature against Google's public keys. Code you add that calls other Admin APIs (creating users, say) needs a service account: download its key from **Project settings > Service accounts**, keep it outside this folder (never commit it), and point `GOOGLE_APPLICATION_CREDENTIALS` at it.

## Run it in dev mode

1. `cp .env.example .env` and set `PERMIT_API_KEY`. Leave `PERMIT_PDP_URL=http://localhost:7766` and the Firebase lines as they are.
2. `corepack enable && pnpm install --frozen-lockfile && pnpm --dir emulator install --frozen-lockfile`
3. Start the PDP and the emulator: `docker compose up -d pdp auth`
4. Create the policy and the demo users: `pnpm seed`
5. Start the backend: `pnpm dev` (the API on http://localhost:3000/api, restarted on every change).
6. In another terminal, start the Vue app: `pnpm dev:web`, then open http://localhost:5173. Vite passes `/api` to the backend.

In dev mode the backend keeps its data in `.data/store.json`. `pnpm check:pdp` asks the PDP the questions the tests ask the policy engine (below) and fails if any answer differs.

## How it works

```
Browser (Vue)                     Backend (Express)                         Permit
signIn ──> Firebase Auth / emulator
GET /api/orders ──────────────>   verifyIdToken (firebase-admin)
  Authorization: Bearer <ID token>  checkPermission / issueFreeDelivery /  ──> PDP: permit.check()
                                    checkFulfillingVendor / checkRiderEligibility
                                    createOrder                            ──> API: order instance,
                                                                                Order#vendor role
```

- **Sign-in** (`src/stores/auth.ts`): the Firebase JS SDK signs the user in with Google, or, against the emulator, as a demo user with email and password. After each sign-in the app calls `POST /api/session`, which syncs the user to Permit (the Firebase uid is the Permit user key) and answers their roles. The router (`src/router/index.ts`) waits until Firebase has restored the session before it decides where to go.
- **API calls** (`src/stores/api.ts`, `src/lib/request.ts`): each request sends the current ID token, which the SDK refreshes before it expires, as `Authorization: Bearer`.
- **Authentication** (`backend/src/middleware/authentication.ts`): `verifyIdToken` checks the token with `firebase-admin` and puts the user in `res.locals.user`. No token, or a bad one, is a 401.
- **Authorization** (`backend/src/middleware/permissions/`): each route runs its checks as Express middleware before the handler (`backend/src/router.ts`). A deny is a 403 with the reason; a PDP or API failure is a 502, never a silent deny.

| Route                                         | Check                                                                                                                                  |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `GET/POST /api/meals`, `DELETE /api/meal/:id` | RBAC: `read`, `create`, `delete` on `Meal` (`check-permission.ts`)                                                                     |
| `GET /api/orders`                             | RBAC: `read` on `Order`                                                                                                                |
| `POST /api/orders`                            | RBAC `create`, then ABAC `create-with-free-delivery` on an `Order` with `cost` (`issue-free-delivery.ts`): allowed means free delivery |
| `POST /api/order/:id/fulfill`                 | ReBAC: `fulfill` on the order instance `Order:<id>` (`check-fulfilling-vendor.ts`)                                                     |
| `POST /api/order/:id/assign-rider`            | RBAC: `assign-rider` on `Order`                                                                                                        |
| `POST /api/order/:id/deliver`                 | ABAC: `deliver` with the user's `number_of_rides` and the order's `cost` (`check-rider-eligibility.ts`)                                |

When it saves a new order, `createOrder` (`backend/src/controllers/orders.ts`) creates the order as a resource instance in Permit and gives the meals' vendor the `vendor` role on it. That is the relationship the ReBAC check reads. If Permit can't be reached, the order isn't saved.

The PDP learns of each new role assignment a few seconds after the API takes it, so a vendor who fulfills an order the moment it is placed may be denied once.

## The policy

`setup/policy.ts` holds the whole policy as data, and `setup/setup.ts` writes it through Permit's API (a 409 means it exists, and it is updated instead):

- **Resources**: `Meal` (`create`, `read`, `delete`) and `Order` (`create`, `read`, `fulfill`, `assign-rider`, `deliver`, `create-with-free-delivery`), with the attribute `cost` (number) and the instance role `vendor` (`read`, `fulfill`).
- **User attribute**: `number_of_rides` (number).
- **Roles**: `customer` (`Meal:read`, `Order:create`, `Order:read`), `vendor` (all of `Meal`, `Order:read`), `rider` (`Order:read`), `admin` (everything but `create-with-free-delivery`). Vendors fulfill only through the instance role, and riders deliver only through the rules below.
- **Resource sets**: `free_delivery_orders` (`cost` ≥ 500) and `paid_delivery_orders` (`cost` < 500). **User set**: `eligible_riders` (`number_of_rides` ≥ 500).
- **Rules**: customers and admins may `create-with-free-delivery` on `free_delivery_orders`; riders may `deliver` `paid_delivery_orders`; `eligible_riders` may `deliver` `free_delivery_orders`.

[![The Permit policy editor: the Admin role's permissions on Meal, Order and the Free delivery and Paid delivery resource sets](screenshots/console-policy.png)](screenshots/console-policy.png)

[![The Permit ABAC Rules tab: the Eligible riders user set and the Paid delivery orders and Free delivery orders resource sets](screenshots/console-abac-rules.png)](screenshots/console-abac-rules.png)

## Data

The backend keeps meals, orders and each rider's `number_of_rides` in a JSON file (`backend/src/database.ts`), standing in for a database. It sends the rides and the order's cost to Permit with each check, so Permit keeps no attributes. The backend takes prices from the menu and the vendor and customer from the signed-in user, never from the request, and an order holds meals from one vendor. The store keeps the newest 30 meals and 50 orders.

## From the blog post

The post builds this app step by step. This folder has the finished app, with the post's file layout where it could keep it:

| Post step                             | Here                                                                                                                 |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Firebase project and Google sign-in   | `src/stores/auth.ts`, `src/views/SignInView.vue`; the Auth Emulator by default (`emulator/`)                         |
| Guarding routes                       | `src/router/index.ts`                                                                                                |
| Sending the ID token                  | `src/stores/api.ts`                                                                                                  |
| Verifying the ID token in Express     | `backend/src/middleware/authentication.ts`                                                                           |
| Permit SDK and PDP                    | `backend/src/middleware/permissions/permit.ts`, the `pdp` service                                                    |
| RBAC: roles and `checkPermission`     | `setup/policy.ts`, `backend/src/middleware/permissions/check-permission.ts`                                          |
| ABAC: free delivery                   | `free_delivery_orders`, `backend/src/middleware/permissions/issue-free-delivery.ts`                                  |
| ABAC: rider eligibility               | `eligible_riders`, `backend/src/middleware/permissions/check-rider-eligibility.ts`                                   |
| ReBAC: the fulfilling vendor          | `Order#vendor`, `backend/src/middleware/permissions/check-fulfilling-vendor.ts`, `backend/src/controllers/orders.ts` |
| Policy set up in the Permit dashboard | `setup/setup.ts` writes it                                                                                           |

What differs from the post's code:

- The setup service writes the policy, the demo users and their roles; the post clicks them together in the dashboard, and creates each order's instance and vendor role by hand.
- `createOrder` creates the order instance and the `Order#vendor` assignment itself, before it saves the order.
- Denies answer 403 (the post answers 401, which means "not signed in"); Permit failures answer 502.
- Assigning a rider asks Permit (`assign-rider`); the post's route had no check.
- Each rider's `number_of_rides` comes from the app's data and goes up with each delivery; the post used a fixed number.
- The backend computes prices, the delivery fee and the grand total; the post's frontend computed the fee.
- The router waits for Firebase to restore the session before it redirects, so a reload no longer lands on the sign-in page.
- The middleware are factories that take the Permit client, the store and the token verifier, so the tests can pass fakes.
- The frontend calls a relative `/api`, served by the same Express app, instead of `localhost:3000`.
- Current majors: Vue 3.5, PrimeVue 4.5 (the last MIT-licensed line; PrimeVue 5 needs a commercial license key), Pinia 4, Vue Router 5, Express 5, Firebase 13 and `firebase-admin` 14, on Node 24.

## Screenshots

Taken against a local Permit with `pnpm screenshots`, in a 1440×900 browser at 2× pixel density.

The sign-in page against the Auth Emulator:

![The sign-in page: Sign in with Google, and a button for each demo user with their role](screenshots/sign-in.png)

Cora Customer's cart, 630 before delivery:

![Cora Customer's cart: two Salmon rolls and a Sushi platter, a total of 630, the delivery note and Order Now](screenshots/cart.png)

Pizza Palace may not fulfill the Sushi Spot order (ReBAC):

![Pizza Palace on the Vendor page with a Not permitted toast: only the vendor of the order (or an admin) may fulfill it](screenshots/vendor-denied.png)

Pizza Palace fulfills its own order:

![Pizza Palace on the Vendor page with an Order Fulfilled toast](screenshots/vendor-fulfilled.png)

Ravi Rider, with 40 rides, may not deliver the order with free delivery (ABAC):

![Ravi Rider on the Rider page with a Not permitted toast: you may not deliver the 630 order with 40 rides](screenshots/rider-denied.png)

## Checks

Lint (oxlint, oxfmt, strict TypeScript through `vue-tsc`) and test:

```
pnpm lint
pnpm test
```

`pnpm fix` applies the fixes both tools can make. Comments wrap at 100 columns: oxfmt rewraps JSDoc comments, and a local oxlint rule, `tools/comment-width.ts`, rewraps `//` comments.

The unit tests serve the API in-process with a fake token verifier and a fake `permitio` client, so they need no PDP, emulator or Permit account. The fake answers checks through `e2e/policy-engine.ts`, which evaluates `setup/policy.ts` as Permit does (roles, instance roles, condition sets and their rules). They cover every route's allow, deny and error paths, the 499/500 boundary, the session sync, setup, the mock Permit, and the frontend's API client, Firebase config and stores. `pnpm check:pdp` runs the policy engine's questions against a real PDP, so the engine can't drift from Permit.

### Browser tests

`e2e/smoke.spec.ts` drives the built app in Chromium with [Playwright](https://playwright.dev). It signs in through the Auth Emulator as the demo users, places an order under 500 and one over, checks the delivery fee and free delivery, and checks a ReBAC deny and allow (fulfill) and an ABAC deny and allow (deliver). Any console error, uncaught exception, failed request or unexpected error response fails the test.

Playwright starts the Auth Emulator (`e2e/firebase.json`, port 39099), `e2e/mock-permit.ts` (a stand-in for the PDP and the few API calls the backend makes, answering from the policy engine) and the built app. It needs no Permit account, Google account or `.env`.

```
pnpm --dir emulator install --frozen-lockfile   # once
pnpm exec playwright install chromium           # once
pnpm test:e2e
```

CI runs the unit tests, the browser tests, a dependency audit of both lockfiles and the Docker builds on every push and pull request that changes this folder (`.github/workflows/vue-firebase-abac-rebac.yaml`). Install the repository's prek hooks to run the same checks before each commit (see the [repository README](../README.md)).

## Dependencies

The browser libraries are dev dependencies: Vite bundles them into `dist/`, so the Docker image installs only Express, `firebase-admin` and `permitio`.

`pnpm-workspace.yaml` overrides two transitive dependencies to versions that fix open advisories: the `help-me` that `permitio` pulls in through `pino-pretty`, and the `@grpc/grpc-js` of Firebase's Firestore SDK (which the app doesn't use, but the `firebase` package installs). `emulator/pnpm-workspace.yaml` does the same for the Firebase CLI's `tar`, `glob`, `minimatch`, `@opentelemetry/core` and `uuid`.

## Credits

The app, its Firebase sign-in and its ABAC and ReBAC design are by [Obum](https://github.com/obumnwabude), from [permitio/permit-vue-example](https://github.com/permitio/permit-vue-example) (`firebase-abac-rebac` branch), written for the blog post above.
