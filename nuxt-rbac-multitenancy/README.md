# Nuxt multi-tenant RBAC

A food delivery app in Nuxt where every city is a separate tenant, and one server middleware asks [Permit.io](https://www.permit.io) whether the caller's role in their city allows each meal and order request. It is the app the blog post [Implementing Multi-Tenant RBAC in Nuxt.js](https://www.permit.io/blog/implementing-multi-tenant-rbac-in-nuxtjs) walks through.

[![customer1's cart in California, with California's menu below it](screenshots/customer-cart.png)](screenshots/customer-cart.png)

Built with Nuxt 4, Vue 3, PrimeVue 4, Pinia, Tailwind CSS 4 and the `permitio` SDK, with a local Permit PDP in Docker Compose.

[nuxt-food-delivery](../nuxt-food-delivery) is the same app taken further: it adds ABAC (free delivery and experienced riders) and ReBAC (only the order's own vendor and rider may act on it).

## What it shows

- **RBAC**: customers place orders, vendors manage meals and fulfill orders, riders deliver them, and admins assign riders and may do everything else.
- **Multitenancy**: California and Washington are Permit tenants. Roles are granted per city, so a vendor in Washington is denied everything in California, and a user sees only the menu and orders of a city where they hold a role.
- **Enforcement in one place**: `server/middleware/permissions/check-role.ts` maps each meal and order route to a resource and an action, and asks Permit before the route runs. A deny answers 403.
- **Syncing users to Permit**: the **Manage** dialog grants and revokes roles per city through `POST /users`, which syncs the user and assigns or unassigns the role in that tenant.

## The personas

There is no sign-in. The sidebar's **Manage** dialog stands in for it: type any user key (or pick a demo user), choose a city, and grant or revoke a role. The app then acts as that user in that city. The setup service creates these users:

| User        | Role and city                      | What to try                                                |
| ----------- | ---------------------------------- | ---------------------------------------------------------- |
| `customer1` | customer in California             | Orders from California's menu; denied in Washington        |
| `customer2` | customer in Washington             | Sees only Washington's menu and orders                     |
| `vendor1`   | vendor in California               | Fulfills orders and manages California's menu              |
| `vendor2`   | vendor in Washington               | Manages Washington's menu; denied everything in California |
| `rider1`    | rider in California                | Delivers California's orders                               |
| `rider2`    | rider in Washington                | Cannot be assigned to a California order until granted     |
| `admin1`    | admin in California and Washington | Assigns riders, and may do everything else, in both cities |

A walk through:

1. As `customer1` in California, order a Margherita pizza. As `customer1`, press **Fulfill** on the Vendor page: denied.
2. Switch `customer1` to Washington: the menu and the orders do not load, because `customer1` has no role there.
3. As `vendor1`, fulfill the order.
4. As `admin1`, assign `rider2` to it: refused, because `rider2` is a rider in Washington only. Assign `rider1`.
5. As `rider1`, deliver it.
6. As `rider2`, open **Manage**, pick California and the `rider` role, and press **Grant**: California's orders now load for `rider2`.

## Requirements

- Docker with Compose.
- A Permit.io environment made for this example, and its API key (Permit dashboard: **Settings > API Keys**). The setup service writes this example's policy and demo users into it, so don't use an environment you need for anything else.
- For dev mode: Node 24 (see `.nvmrc`) and pnpm (`corepack enable`).

## Run it with Docker Compose

1. `cp .env.example .env` and set `NUXT_PERMIT_TOKEN` in `.env`.
2. `docker compose up --build`
3. Open http://localhost:3000.

Compose starts three services:

- **`pdp`**: Permit's policy decision point (`permitio/pdp-v2`), connected to your environment, on port 7766. The app sends every check to it.
- **`setup`**: creates the resources, roles, tenants and demo users in your environment through Permit's API (`setup/setup.ts`), then exits. It is safe to re-run: `docker compose run --rm setup`.
- **`app`**: the Nuxt app, started once `setup` has finished and the PDP is healthy.

`APP_PORT` and `PDP_PORT` in `.env` change the host ports. To use a Permit backend running on this machine, set `NUXT_PERMIT_API_URL=http://host.docker.internal:8000`.

Stop it with `docker compose down`. The app keeps its meals and orders in the `app-data` volume; `docker compose down -v` removes them, and the app starts again from the demo menu.

## Run it in dev mode

1. `cp .env.example .env` and set `NUXT_PERMIT_TOKEN`. Leave `NUXT_PERMIT_PDP=http://localhost:7766`, or use Permit's Cloud PDP, `https://cloudpdp.api.permit.io`, which answers these RBAC checks too.
2. `corepack enable && pnpm install --frozen-lockfile`
3. Start only the PDP: `docker compose up -d pdp`
4. Create the policy and the demo users: `pnpm seed`
5. `pnpm dev`, then open http://localhost:3000.

In dev mode the app keeps its data in `.data/database.json`.

## How it works

### Configuration

`nuxt.config.ts` declares the Permit settings as server-only runtime config, and Nuxt fills them at startup from `NUXT_PERMIT_TOKEN`, `NUXT_PERMIT_PDP` and `NUXT_PERMIT_API_URL`. The API key is never built into the app. `server/utils/permit.ts` makes one Permit client from them, and stops the server with a clear message when the token is missing.

### The tenant

The sidebar's city switcher (`app/stores/city.ts`) is the tenant selector. It keeps the city in a cookie, so server-side rendering uses the same city, and every API request sends the current user and city as the `user` and `city` headers. In production, take the user from your session instead.

### The check

`server/middleware/permissions/check-role.ts` runs before every route. For a meal or order route it looks up the route's permission, then asks Permit:

```ts
permit.check(user, action, { type: resource, tenant: city });
```

| Route                          | Resource and action    | Roles allowed   |
| ------------------------------ | ---------------------- | --------------- |
| `GET /meals`                   | `Meal` `read`          | every role      |
| `POST /meals`                  | `Meal` `create`        | vendor, admin   |
| `DELETE /meal/:id`             | `Meal` `delete`        | vendor, admin   |
| `GET /orders`                  | `Order` `read`         | every role      |
| `POST /orders`                 | `Order` `create`       | customer, admin |
| `POST /order/:id/fulfill`      | `Order` `fulfill`      | vendor, admin   |
| `POST /order/:id/assign-rider` | `Order` `assign-rider` | admin           |
| `POST /order/:id/deliver`      | `Order` `deliver`      | rider, admin    |

A deny answers 403 and the route never runs; a PDP failure answers 502 and is logged. A meal or order route that the table lacks answers 404, so a new route cannot skip the check by accident. The routes under `server/routes/` then only do their work, on the caller's city's data.

`POST /order/:id/assign-rider` makes one more check, for the rider rather than the caller: only someone who may `deliver` orders in this city can be assigned.

With RBAC alone, a role applies to every order in the city: any vendor there may fulfill any order, and any rider may deliver any order. [nuxt-food-delivery](../nuxt-food-delivery) narrows that to the order's own vendor and rider with ReBAC.

### Syncing users

`server/routes/users.post.ts` backs the **Manage** dialog. It calls `permit.api.users.sync` to create the user when Permit does not know them, then `permit.api.roleAssignments.assign` or `unassign` with the city as the tenant. It asks Permit nothing itself: it is the demo's user switcher. A real app syncs users at sign-up and guards role changes.

### The policy

`setup/policy.ts` holds the policy as data, and `setup/setup.ts` writes it:

- **Resources**: `Meal` (`create`, `read`, `update`, `delete`) and `Order` (`create`, `read`, `fulfill`, `assign-rider`, `deliver`).
- **Roles**: `customer`, `vendor`, `rider` and `admin`, with the permissions in the table above.
- **Tenants**: `california` and `washington`.

The blog post builds the same policy by hand in the Permit dashboard's Policy Editor:

![The Policy Editor in the Permit console with the admin and customer roles](screenshots/permit-policy-editor.png)

The Directory lists each user's role in the selected tenant. In California, only the California personas and `admin1` hold a role:

![The Permit console's Directory for the California tenant](screenshots/permit-directory-california.png)

## Screenshots

Taken against a local Permit environment set up by the setup service, at 1440×900 with 2× pixel density.

`customer1` presses **Fulfill** on the Vendor page: Permit denies it, because customers may not fulfill orders.

![Customer denied fulfilling an order](screenshots/customer-fulfill-denied.png)

`vendor1` fulfills the order.

![Vendor fulfills an order](screenshots/vendor-fulfilled.png)

`admin1` tries to assign `rider2`, a rider in Washington, to a California order: refused.

![Admin cannot assign a rider from another city](screenshots/admin-rider-from-other-city.png)

`rider1` delivers the order.

![Rider delivers an order](screenshots/rider-delivered.png)

`customer1` switched to Washington, where they have no role: the menu does not load.

![Customer with no role in Washington](screenshots/customer-no-role-in-washington.png)

The **Manage** dialog, which stands in for sign-in: grant or revoke a role in a city.

![Manage user dialog](screenshots/manage-user-dialog.png)

## Checks

Lint (oxlint, oxfmt, strict TypeScript through `nuxt typecheck`) and test:

```
pnpm lint
pnpm test
```

`pnpm fix` applies the fixes both tools can make.

The tests serve the API routes in-process with h3, behind the check-role middleware, and replace the app's Permit client with a fake, so they need neither a PDP nor a Permit account.

`e2e/personas.spec.ts` is a Playwright test that walks through the demo in Chromium: each persona opens its pages and is allowed or denied (a 403 and a "Denied by Permit" toast) as the policy says. Any browser console error or unexpected failed request fails it. It runs the built app against `e2e/fake-permit.ts`, a test-only stand-in for the PDP and Permit's API that decides from `setup/policy.ts` and the demo users in `shared/demo.ts`.

```
pnpm exec playwright install chromium
pnpm build
pnpm test:e2e
```

CI runs the tests, the browser test, a dependency audit and the Docker build on every push and pull request that changes this folder (`.github/workflows/nuxt-rbac-multitenancy.yaml`).

## Dependencies

The UI uses PrimeVue 4.5, the last MIT-licensed PrimeVue release. PrimeVue 5 ships under a commercial license that requires a license key. `pnpm-workspace.yaml` overrides some of Nuxt's build-time dependencies to versions that fix open advisories, and records the one advisory without a fixed release, with the reason it does not apply.

## Credits

Ported from the `rbac-multitenancy` branch of [permitio/permit-nuxt-example](https://github.com/permitio/permit-nuxt-example/tree/rbac-multitenancy), written by [Obum](https://github.com/obumnwabude), for the Permit blog post. The port moves it to Nuxt 4 and current dependencies, checks reads as well as writes so each city sees only its own data, answers denies with a 403 instead of a 200, fixes meal deletion (which removed every meal), makes the API key a runtime setting, and adds the setup service, the tests and Docker Compose.
