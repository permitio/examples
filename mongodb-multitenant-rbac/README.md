# Multi-tenant RBAC with MongoDB and Permit.io

A support desk where each company is a tenant. A user's role in a company (`admin`, `agent` or
`customer`) decides what it may do with that company's tickets, and a customer reads only the
tickets it created. MongoDB stores the companies, users and tickets; [Permit.io](https://www.permit.io)
stores the roles and makes every decision.

[![Lisa, a customer of Company A, sees only her own tickets. Creating one answered 201; resolving one answered 403](screenshots/customer-denied-update.png)](screenshots/customer-denied-update.png)

- Express and Mongoose, with JWT sign-in. The page is plain HTML and JavaScript.
- Each company is a Permit tenant, and each ticket a `Ticket` resource instance in its company's
  tenant. The ticket's creator gets the instance role `Ticket#viewer`, so a customer may read the
  tickets it created and no others.
- The ticket list asks Permit which tickets the user may read in one of two ways, picked on the
  page: one `getUserPermissions` call turned into a MongoDB filter, or a `bulkCheck` over the
  tickets.

It is the app of the blog post
[Implement Multi-Tenancy Role-Based Access Control (RBAC) in MongoDB](https://www.permit.io/blog/implement-multi-tenancy-rbac-in-mongodb).
[Miracle Onyenma](https://github.com/miracleonyenma) wrote it as
[permitio/mongo-rbac-example](https://github.com/permitio/mongo-rbac-example), and it moved here.
[Changes from the post](#changes-from-the-post) lists what is different.

## What's in it

- **The app** (`src/`, `public/`): an Express server on http://localhost:3000 that serves the page
  and its API.
- **MongoDB** (`mongo`), run as a one-node replica set, because the app writes in transactions.
- **A local PDP** (`permitio/pdp-v2`), connected to your Permit environment, which makes the
  decisions.
- **`setup`**: a one-shot service that writes the policy to Permit, then the demo companies, users
  and tickets to MongoDB and Permit. It adds what is missing and leaves the rest, so it is safe to
  run again.

| Route                         | What it does                                                                                                                               |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `POST /api/auth/register`     | Creates a user, syncs it to Permit with the role `viewer` in the `default` tenant, and answers a token.                                    |
| `POST /api/auth/login`        | Answers a token for an email and password.                                                                                                 |
| `POST /api/companies`         | Creates a company and its Permit tenant, and makes the user its `admin`.                                                                   |
| `GET /api/companies`          | The user's companies, with its roles in each (from the PDP).                                                                               |
| `POST /api/companies/members` | Adds a user (by `userId` or `email`) to a company as `agent` or `customer`. Only the company's admins may: others get 403.                 |
| `POST /api/tickets`           | Creates a ticket in a company, if Permit allows `create` there, and gives its creator `Ticket#viewer` on it.                               |
| `GET /api/tickets`            | The tickets Permit lets the user read, in all its companies. `?filter=query` (the default) or `?filter=bulk-check` picks how the app asks. |
| `PUT /api/tickets/:id`        | Changes a ticket's subject, description or status, if Permit allows `update` on that ticket.                                               |
| `DELETE /api/tickets/:id`     | Deletes a ticket and its Permit instance, if Permit allows `delete` on that ticket.                                                        |

Every route but register and login needs `Authorization: Bearer <token>`, and answers 401 without a
valid one. A denied action answers 403, and a PDP or Permit API that does not answer gives 502.
Each client IP gets 300 requests a minute, past which the app answers 429.

## Demo users

Setup creates two companies with a ticket or two each. Every demo user's password is
`support-desk-demo`; the page signs them in with one click.

| User           | Email                     | Company   | Role       | Reads                      | May also                       |
| -------------- | ------------------------- | --------- | ---------- | -------------------------- | ------------------------------ |
| Sara Admin     | `sara@company-a.example`  | Company A | `admin`    | all of Company A's tickets | update and delete, add members |
| Mark Agent     | `mark@company-a.example`  | Company A | `agent`    | all of Company A's tickets | update                         |
| Lisa Customer  | `lisa@company-a.example`  | Company A | `customer` | the tickets she created    | create                         |
| John Admin     | `john@company-b.example`  | Company B | `admin`    | all of Company B's tickets | update and delete, add members |
| Emma Agent     | `emma@company-b.example`  | Company B | `agent`    | all of Company B's tickets | update                         |
| David Customer | `david@company-b.example` | Company B | `customer` | the tickets he created     | create                         |

All of them may create tickets in their own company, and none may do anything in the other one.
Sign-up makes new users, who see nothing until they create a company or an admin adds them to one.

[![Sara, the admin of Company A, sees both of its tickets](screenshots/admin.png)](screenshots/admin.png)

## Requirements

- Docker with Compose.
- A Permit.io environment made for this example, and its environment API key (see
  [Get your API key](https://docs.permit.io/overview/get-api-key)). Setup writes the policy and the
  demo data into it.
- For dev mode and the tests: Node 24 (see `.nvmrc`) and pnpm through Corepack.

## Run it with Docker Compose

1. Copy the settings: `cp .env.example .env`. Set `PERMIT_API_KEY`, and set `JWT_SECRET` to the
   output of `openssl rand -hex 32`.
2. Start everything: `docker compose up --build`. MongoDB and the PDP start, `setup` writes the
   policy and the demo data and exits, then the app starts.
3. Open http://localhost:3000 and pick a demo user.

[![The page signed out: a button for each demo user, with its company and role, and the sign-in and sign-up forms](screenshots/signed-out.png)](screenshots/signed-out.png)

`docker compose run --rm setup` runs the setup again. `docker compose down -v` stops everything and
deletes the MongoDB data; the next start writes the demo data again.

The demo users' password is public, so Compose publishes the app, the PDP and MongoDB on 127.0.0.1
only. Don't expose them as they are.

## Dev mode

The app runs on the host with `node --watch`, against MongoDB and the PDP from Compose:

```sh
corepack enable
pnpm install
docker compose up -d mongodb pdp
pnpm setup-demo
pnpm dev
```

`pnpm dev` and `pnpm setup-demo` read `.env`, where `PERMIT_PDP_URL` and `MONGODB_URI` point at the
ports Compose publishes. `MONGODB_URI` may also be a MongoDB Atlas cluster, which runs transactions
as it is.

## How it works

### The policy

`setup` writes it through Permit's API (`src/write-policy.ts`):

| Role            | Where                                     | `Ticket` permissions                      |
| --------------- | ----------------------------------------- | ----------------------------------------- |
| `admin`         | a company's tenant                        | create, read, update, delete              |
| `agent`         | a company's tenant                        | create, read, update                      |
| `customer`      | a company's tenant                        | create                                    |
| `viewer`        | `default`, and companies the user created | none: it marks a user as known to the app |
| `Ticket#viewer` | one ticket                                | read                                      |

[![The Policy Editor of the Permit console: the Ticket actions each role has](screenshots/permit-policy.png)](screenshots/permit-policy.png)

[![The Roles tab of the Permit console: admin, agent, customer and viewer, and the Ticket#viewer instance role](screenshots/permit-roles.png)](screenshots/permit-roles.png)

A company's `_id` is its tenant's key, and a user's `_id` is its Permit user key. A ticket is the
instance `Ticket:<_id>` in its company's tenant. The creator of a ticket gets `Ticket#viewer` on it,
which is what lets a customer read its own tickets and only those:

[![The Directory of the Permit console for Company A: Sara has admin, Mark agent and Lisa customer; Mark and Lisa hold Ticket#viewer on the tickets they created](screenshots/permit-directory.png)](screenshots/permit-directory.png)

### Where the app asks Permit

| Action                     | Check                                                                        | Code                                            |
| -------------------------- | ---------------------------------------------------------------------------- | ----------------------------------------------- |
| List tickets, `query`      | `getUserPermissions` for the user's tenants and tickets, as a MongoDB filter | `src/utils/permit/filterQueryByPermission.ts`   |
| List tickets, `bulk-check` | `bulkCheck` of `read` on each of the user's companies' tickets               | `src/utils/permit/filterTicketsByPermission.ts` |
| Create a ticket            | `check(user, 'create', { type: 'Ticket', tenant: company })`                 | `src/controllers/ticketController.ts`           |
| Update, delete             | `check(user, action, 'Ticket:<id>')` on the ticket's instance                | `src/controllers/ticketController.ts`           |
| Add a member               | the user's roles in the company's tenant must include `admin`                | `src/controllers/companyController.ts`          |

The two ways of listing tickets give the same answer. The `query` filter asks the PDP once,
whatever the number of tickets, and lets MongoDB do the filtering: a company where the user's role
grants `Ticket:read` adds all its tickets, and a ticket where it holds `Ticket#viewer` adds that
ticket. The two are joined with `$or`, and a user with neither gets a filter that matches nothing.
`bulk-check` reads the user's companies' tickets and asks about each of them in one call.

[![Mark, an agent, resolved a ticket (200), but may not delete it (403)](screenshots/agent-denied-delete.png)](screenshots/agent-denied-delete.png)

### Writes to MongoDB and Permit

Creating a company, a member or a ticket writes to MongoDB and to Permit. The app does it in a
MongoDB transaction that it commits only once Permit has answered, so a Permit error leaves nothing
behind in MongoDB. That is why MongoDB runs as a replica set. The Permit SDK sends these writes
through the PDP (`proxyFactsViaPdp`), which waits until it has the change itself, so a customer
reads the ticket it just created on the next request.

## Tests

```sh
docker compose up -d mongodb      # the tests use it, in their own databases
pnpm test                         # unit and API tests (vitest)
pnpm exec playwright install chromium
pnpm test:e2e                     # the page in Chromium (Playwright)
pnpm lint                         # oxlint, oxfmt and tsc
```

- `pnpm test` runs the API through `supertest` against a real MongoDB (`MONGODB_TEST_URI`, by
  default `mongodb://127.0.0.1:27017/?directConnection=true`) and a stand-in for Permit
  (`test/fake-permit.ts`) that answers the way the PDP running this policy does. It covers every
  role on every route, both ways of listing tickets, and the rollback when Permit fails.
- `pnpm test:e2e` starts the app with `e2e/server.ts`, against an HTTP stand-in for the PDP and
  Permit's API (`e2e/mock-permit.ts`) and the database `support-desk-e2e` (`E2E_MONGODB_URI`), and
  signs in as the demo users in Chromium. With `PERMIT_PDP_URL`, `PERMIT_API_URL` and
  `PERMIT_API_KEY` set, it uses a real PDP and Permit instead.

CI (`.github/workflows/mongodb-multitenant-rbac.yaml`) runs all of them, with MongoDB in a container,
and builds the Docker image.

## Changes from the post

The post builds the app step by step from the `starter` branch of the original repository
([commit 5633558](https://github.com/permitio/mongo-rbac-example/tree/5633558dea3b4472b4136e576cf361c1a7584a4c)).
This folder is the finished app, its `permit` branch, with these changes:

- **Customers read only their own tickets.** The post's policy gives `customer` no way to read a
  ticket. Here the ticket's creator gets the instance role `Ticket#viewer` on it.
- **The `query` filter joins the two kinds of grant with `$or`.** The post's
  `filterQueryByPermission` puts the tenant and ticket conditions in one filter, so they must both
  match: an agent who created a ticket saw only that one. A user with no grant got an empty filter,
  which matched every ticket in the database, other companies' included.
- **Update and delete check the ticket's instance,** `Ticket:<id>`, and delete removes that
  instance. Updates change only the subject, description and status.
- **Only a company's admins may add members.** Before, any signed-in user could add anyone to any
  company.
- **`GET /api/users` is gone.** It answered every user's record, password hash included, without
  sign-in.
- **A Permit error fails the request** (502), and the transaction undoes the MongoDB write. Before,
  the errors were logged and the request went on, which left MongoDB and Permit out of step.
- **Settings come from the environment**: the PDP URL was fixed, and the JWT secret had a default.
  `JWT_SECRET` is now required.
- **The SDK calls are the current ones**: `permit.api.users.sync`, `permit.api.tenants.create` and
  `permit.api.users.assignRole` replace the deprecated `permit.api.syncUser`, `createTenant` and
  `assignRole`.
- **A ticket's company is required,** as the post describes it.
- **The page, Docker Compose, the setup and the tests are new.** The original had only the API.

## Credits

[Miracle Onyenma](https://github.com/miracleonyenma) wrote the original app. The original is under
the ISC license (its `package.json`), kept in [LICENSE](LICENSE).
