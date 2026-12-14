# Data filtering and field masking with Prisma and Permit.io

A list of sales deals, read through one Prisma query. The
[`@permitio/permit-prisma`](https://github.com/permitio/permit-prisma) extension asks
[Permit.io](https://www.permit.io) which deals the user may read and returns only those, then
masks each deal's price and discount unless the user may read them on that deal. The app's own
code never filters or masks.

[![The account manager sees the three EMEA deals; prices and discounts show on the two Alder Foods deals it manages and are masked on the Birch Logistics deal](screenshots/manager-own-account-prices.png)](screenshots/manager-own-account-prices.png)

- **Data filtering** (`enableDataFiltering`): a `findMany` returns only the rows the user may
  `read`. The extension asks the PDP once and adds `id IN (...)` to the query.
- **Field masking** (`fieldMasking`): `price` and `discount` come back as `null` on every deal
  where the user may not `read_price` or `read_discount`. One permission lookup covers the whole
  result.
- **Fails closed**: when the PDP does not answer, the user gets no deals, a masked price on a
  deal it opens, and a 403 on a deal it may not check.
- **ReBAC**: users hold roles on regions and accounts, and Permit passes them down to the
  accounts and deals below.

Express, Prisma 7 with PostgreSQL, and a plain HTML page.

> [!NOTE]
> Field masking is in permit-prisma's `main` branch
> ([commit 1bfef95](https://github.com/permitio/permit-prisma/commit/1bfef959209ce7eb44a5fb63f7088fe5f738ca09)),
> but npm has only 0.0.2, which predates it. Until a release with it is on npm, the example installs
> `vendor/permitio-permit-prisma-0.1.0-1bfef95.tgz`, built from that commit by
> `tools/build-permit-prisma.sh` (sha256
> `e9d8ae210855e8a0092d308aa2f370501c85f69ef082378ad0a3d2a36ae193ba`). Once the release is out,
> depend on it from npm and delete `vendor/` and the script.

## What's in it

- **The app** (`src/`, `public/`): an Express server on http://localhost:3000 that serves the
  page and its API.
- **Postgres**, with the regions, accounts and deals.
- **A local PDP** (`permitio/pdp-v2`), connected to your Permit environment, which makes the
  decisions.
- **`setup`**: a one-shot service that creates the tables (`prisma db push`), writes the policy,
  the resource instances and the demo users' roles to Permit, and the demo rows to Postgres. It
  adds what is missing and resets the demo users' roles, so it is safe to run again.

| Route                | What it does                                                                                       |
| -------------------- | -------------------------------------------------------------------------------------------------- |
| `GET /api/users`     | The demo users.                                                                                    |
| `GET /api/deals`     | The deals the user may read, with `price` and `discount` set to `null` where it may not read them. |
| `GET /api/deals/:id` | One deal, masked the same way. A deal the user may not read (or that doesn't exist) answers 403.   |

The demo has no sign-in: the page sends the chosen demo user's key in the `X-Demo-User` header, and
the API answers 400 without one. A real app takes the user from its session. Each client IP gets
300 requests a minute.

## Demo users

| User                  | Holds                                   | Deals listed           | Price and discount shown on |
| --------------------- | --------------------------------------- | ---------------------- | --------------------------- |
| `analyst@example.com` | `analyst` on both regions               | all five               | all five                    |
| `manager@example.com` | `rep` on EMEA, `manager` on Alder Foods | the three EMEA deals   | the two Alder Foods deals   |
| `rep@example.com`     | `rep` on the Americas                   | the two Americas deals | none                        |
| `guest@example.com`   | nothing                                 | none                   | none                        |

[![The pricing analyst sees all five deals with every price and discount](screenshots/analyst-every-price.png)](screenshots/analyst-every-price.png)

## Requirements

- Docker with Compose.
- A Permit.io environment made for this example, and its environment API key (see
  [Get your API key](https://docs.permit.io/overview/get-api-key)). Setup writes the policy and
  the demo roles into it.
- For dev mode and the tests: Node 24 (see `.nvmrc`) and pnpm through Corepack.

## Run it with Docker Compose

1. Copy the settings: `cp .env.example .env`, and set `PERMIT_API_KEY`.
2. Start everything: `docker compose up --build`. Postgres and the PDP start, `setup` writes the
   tables, the policy and the demo data and exits, then the app starts.
3. Open http://localhost:3000 and pick a demo user.

`docker compose run --rm setup` runs the setup again. `docker compose down -v` stops everything
and deletes the database; the next start writes the demo rows again.

The app has no sign-in, so Compose publishes the app, the PDP and Postgres on 127.0.0.1 only, and
`pnpm dev` listens on 127.0.0.1 unless `HOST` says otherwise. Don't expose them as they are.

## Dev mode

The app runs on the host with `node --watch`, against Postgres and the PDP from Compose:

```sh
corepack enable
pnpm install
pnpm generate                        # the Prisma Client, into generated/
docker compose up -d postgres pdp
set -a; . ./.env; set +a             # prisma db push reads DATABASE_URL from the environment
pnpm exec prisma db push             # the tables
pnpm setup-demo
pnpm dev
```

`pnpm dev` and `pnpm setup-demo` read `.env`, where `PERMIT_PDP_URL` and `DATABASE_URL` point at the
ports Compose publishes.

## How it works

### The Prisma client

`src/db.ts` extends the Prisma Client once, and each request queries through `$forUser`:

```ts
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) }).$extends(
  createPermitClientExtension({
    permitConfig: { token: apiKey, pdp: pdpUrl, apiUrl },
    enableAutomaticChecks: true,
    enableDataFiltering: true,
    fieldMasking: { Deal: { fields: { price: 'read_price', discount: 'read_discount' } } },
  }),
);

// src/app.ts
const deals = await prisma
  .$forUser(user)
  .deal.findMany({ include: { account: { include: { region: true } } } });
```

`$forUser` gives the query its user without sharing it between concurrent requests. With
`enableAutomaticChecks`, a query with no user fails.

### The policy

Setup writes it through Permit's API (`src/policy.ts`, `src/write-policy.ts`). Every row is a
resource instance with the row's id as its key, and each region is the `parent` of its accounts,
each account the `parent` of its deals:

| Resource  | Actions                               | Roles                                                                             |
| --------- | ------------------------------------- | --------------------------------------------------------------------------------- |
| `region`  | `read`                                | `rep`, `analyst`: `read`                                                          |
| `account` | `read`                                | `rep`, `analyst`: `read`, from the same role on the region; `manager`: `read`     |
| `deal`    | `read`, `read_price`, `read_discount` | from the same role on the account. `rep`: `read`; `analyst`, `manager`: all three |

So a `rep` on a region may read every deal in it, an `analyst` may also read their prices and
discounts, and a `manager` of one account may read the prices of that account's deals only.

The policy uses ReBAC rather than an ABAC condition such as "the deal's account is in the user's
accounts" because field masking reads permissions with `getUserPermissions`, which doesn't return
permissions that an ABAC condition grants on single records. A field granted that way would stay
masked.

### What masking covers, and what it doesn't

- Every query that returns deals: `findMany`, `findUnique`, `findFirst`, writes that return the
  record, and deals nested in an `include` from another model.
- An `aggregate`, `groupBy` or `count` that reads `price` or `discount` runs only for a user with
  a role in the tenant that grants the action on every deal. In this policy no one has one, so
  such a query fails with `PermitError`.
- `where` and `orderBy` on a masked field still work, so a user could learn about a masked price
  by filtering or sorting on it. The API offers neither.
- Raw queries (`$queryRaw`) bypass the extension.

### When the PDP fails

The extension fails closed. If the PDP's `/user-permissions` doesn't answer, data filtering finds
no deal the user may read (`GET /api/deals` answers an empty list), and masking finds no
permission (`GET /api/deals/:id` answers the deal with `price` and `discount` set to `null`). If
`/allowed` doesn't answer, the check fails and `GET /api/deals/:id` answers 403. The Permit SDK
logs each error.

[![The sales rep sees the two Americas deals with every price and discount masked; the API answer below shows them as null](screenshots/rep-masked-api-nulls.png)](screenshots/rep-masked-api-nulls.png)

## Tests

```sh
# The tests use Compose's Postgres, in their own databases. Compose reads the whole file, which
# requires a Permit key; the tests themselves need none.
PERMIT_API_KEY=unused docker compose up -d postgres
pnpm generate
pnpm test                             # unit and API tests (vitest)
pnpm exec playwright install chromium
pnpm test:e2e                         # the page in Chromium (Playwright)
pnpm lint                             # oxlint, oxfmt and tsc
```

- `pnpm test` runs the API with the real extension, over a real Postgres (`TEST_DATABASE_URL`, by
  default the `deals_test` database on 127.0.0.1:5432) and a stand-in for the PDP
  (`e2e/stand-in-pdp.ts`). The stand-in evaluates the policy in `src/policy.ts` over the demo
  roles the way the PDP does (`e2e/permit-model.ts`). The tests cover every demo user's deals and
  masked fields, the 403 on a deal the user may not read, and each way the PDP can fail. They
  also cover the policy and the setup's writes.
- `pnpm test:e2e` starts the stand-in and the app (`e2e/server.ts`, with the `deals_e2e`
  database, `E2E_DATABASE_URL`), and checks the page for each demo user in Chromium. With
  `PERMIT_PDP_URL`, `PERMIT_API_URL` and `PERMIT_API_KEY` set, it uses a real PDP instead.

CI (`.github/workflows/prisma-data-filtering.yaml`) runs all of them, with Postgres in a
container, and builds the Docker image.
