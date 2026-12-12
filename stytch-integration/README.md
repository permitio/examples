# Stytch and Permit.io

A webhook service that keeps [Permit.io](https://www.permit.io) in step with a [Stytch](https://stytch.com) B2B project. When a member or an organization changes in Stytch, Stytch sends a webhook; the service reads the member from Stytch and writes it to Permit. Each Stytch organization becomes a Permit tenant, each member a user, and each Stytch role a Permit role in that tenant. A dashboard shows what Permit's PDP then lets each member do.

It runs without a Stytch account: a mock Stytch in this folder answers the app's Stytch API calls and sends it signed webhooks. Point it at your own Stytch project when you want the real thing (see [Use your own Stytch project](#use-your-own-stytch-project)).

[![The dashboard: four Stytch members synced to Permit, with their organizations, roles, and Allowed or Denied for reading, editing and deleting a document, and the webhook deliveries that synced them](screenshots/dashboard.png)](screenshots/dashboard.png)

This example started as [permitio/permit-stytch](https://github.com/permitio/permit-stytch) by Gabriel Manor ([@gemanor](https://github.com/gemanor)), announced in the [Launch Week Day 4: Intelligent Integrations post](https://www.permit.io/blog/launch-week-4-integrations). See [What changed from the original](#what-changed-from-the-original).

## What's in it

| Path                 | What it does                                                                                                                                                       |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/app.ts`         | Two Express apps: the webhook endpoint (`POST /webhooks/stytch`, `GET /healthy`) and the dashboard (`/`, `GET /api/members`, `GET /api/deliveries`), on two ports. |
| `src/webhook.ts`     | Checks each delivery's signature, reads the event, and turns it into a sync.                                                                                       |
| `src/sync.ts`        | The writes to Permit: tenants for organizations, users for members, role assignments for Stytch roles, and the deletes.                                            |
| `src/stytch.ts`      | The two Stytch B2B API calls the sync makes (get a member, get an organization), with `fetch`.                                                                     |
| `src/dashboard.ts`   | Reads the users and tenants back from Permit and asks the PDP, in one bulk check, what each member may do.                                                         |
| `src/policy.ts`      | The policy: the `document` resource and the roles. `src/setup.ts` writes it to your Permit environment.                                                            |
| `src/config.ts`      | Reads the settings from environment variables. Nothing secret is in the code.                                                                                      |
| `public/`            | The dashboard page.                                                                                                                                                |
| `mock/`              | The mock Stytch (`mock/stytch.ts`) and its organizations and members (`mock/seed.ts`).                                                                             |
| `docker-compose.yml` | The PDP (`permitio/pdp-v2`), a one-shot `setup` service, the app, and the mock Stytch (the `mock-stytch` profile).                                                 |
| `test/`, `e2e/`      | Unit tests, and the browser test with its mock Permit (see [Checks and tests](#checks-and-tests)).                                                                 |

## How it works

1. **Signature.** Stytch delivers webhooks through Svix, which signs each one with the endpoint's secret (`svix-id`, `svix-timestamp` and `svix-signature` headers over the raw body). The app checks the signature with the [Standard Webhooks](https://www.standardwebhooks.com) library, the spec Svix signs to, and refuses a delivery older than five minutes. An unsigned or forged request gets a 401 and changes nothing.
2. **Event.** The event type is `source.object_type.action`, such as `direct.member.update` or `scim.member.create`. The sync handles member and organization events from every source (`direct`, `dashboard`, `scim`) and answers 200 to the rest.
3. **Read from Stytch.** Webhooks can arrive out of order, so, as [Stytch recommends](https://stytch.com/docs/resources/workspace-management/webhooks), the app treats a create or update event as a signal and reads the member (`GET /v1/b2b/organizations/{organization_id}/member`) or the organization from Stytch. What it writes is Stytch's current state, not the event's.
4. **Write to Permit.**
   - Organization created or renamed: a tenant whose key is the organization ID and whose name is the organization's name.
   - Member created or updated: the tenant, then a user whose key is the member ID, with the member's email and name. Each Stytch role whose ID is also a Permit role key is assigned in the organization's tenant; Permit roles the member no longer has in Stytch are taken away. Stytch roles with no Permit role are skipped and named in the outcome.
   - Member deleted: the user. Organization deleted: the tenant and the role assignments in it.

   Every write is idempotent, so a retried or replayed delivery is safe. When Stytch or Permit fails, the app answers 502, and Stytch retries the delivery.

5. **Decide.** Your application asks Permit with the Stytch member ID as the user key and the organization ID as the tenant. The dashboard does exactly that, with one bulk check for every member and action.

Every line that asks Permit carries a `// Permit check:` comment, and every line that reads or writes Permit's API a `// Permit read:` or `// Permit write:` comment:

```
git grep -n "Permit check\|Permit read\|Permit write" src
```

## The policy

Setup creates these in your Permit environment. The role keys are Stytch role IDs: `stytch_member` and `stytch_admin` are Stytch's own roles, and `editor` stands for a custom role you would define in Stytch's RBAC settings.

| Object   | Key             | Permissions on `document` |
| -------- | --------------- | ------------------------- |
| Resource | `document`      | `read`, `edit`, `delete`  |
| Role     | `stytch_member` | `read`                    |
| Role     | `editor`        | `read`, `edit`            |
| Role     | `stytch_admin`  | `read`, `edit`, `delete`  |

To sync another Stytch role, add a Permit role with the same key (in `src/policy.ts` or Permit's Policy Editor) and update the member in Stytch.

## The mock Stytch's members

| Member                | Organization | Stytch roles                    | May do to a document |
| --------------------- | ------------ | ------------------------------- | -------------------- |
| `alice@acme.example`  | Acme Inc     | `stytch_member`, `stytch_admin` | read, edit, delete   |
| `bob@acme.example`    | Acme Inc     | `stytch_member`                 | read                 |
| `carol@acme.example`  | Acme Inc     | `stytch_member`, `editor`       | read, edit           |
| `dave@globex.example` | Globex       | `stytch_member`, `stytch_admin` | read, edit, delete   |

Once the app answers, the mock sends a create event for each organization and member. Its own routes stand in for changes made in Stytch's dashboard; each one changes the mock's data and sends the matching signed webhook:

| Route                              | What it does                                                                                   |
| ---------------------------------- | ---------------------------------------------------------------------------------------------- |
| `PUT /mock/members/{member_id}`    | Creates or updates a member: `{ "organization_id", "email_address", "name", "roles": [...] }`. |
| `DELETE /mock/members/{member_id}` | Deletes a member.                                                                              |
| `POST /mock/replay`                | Sends a create event for every organization and member again.                                  |
| `GET /mock/state`                  | The mock's organizations and members.                                                          |

The mock checks the project ID and secret on its Stytch API routes, as Stytch does. Its `/mock/*` routes have no authentication, so Compose publishes its port on localhost only.

## Requirements

- Docker with Compose. For dev mode, also Node 24 (see `.nvmrc`) and pnpm (`corepack enable`).
- A Permit.io environment made for this example, and its API key. See [Get your API key](https://docs.permit.io/overview/get-api-key). The sync writes users and tenants to it.

## Run it with Docker Compose

```
cp .env.example .env    # then set PERMIT_API_KEY
docker compose up --build
```

`.env.example` turns on the `mock-stytch` profile and holds the mock's local test values, so nothing else is needed. Compose starts the PDP, runs `setup` (which writes the policy and exits), starts the app, then the mock Stytch, which sends its members to the app.

Open the dashboard at http://localhost:3001. Webhooks arrive on http://localhost:3000/webhooks/stytch.

## Try it

With the example running, change members in the mock and watch the dashboard (it refreshes every 3 seconds):

```
# Bob gets the editor role: Edit turns to Allowed.
curl -X PUT localhost:4010/mock/members/member-test-5e0b9d4a-2c71-4f88-b1d3-acde0000000b \
  -H 'Content-Type: application/json' -d '{"roles": ["stytch_member", "editor"]}'

# Dave is no longer an admin: Edit and Delete turn to Denied.
curl -X PUT localhost:4010/mock/members/member-test-5e0b9d4a-2c71-4f88-b1d3-acde0000000d \
  -H 'Content-Type: application/json' -d '{"roles": ["stytch_member"]}'

# A new member in Globex.
curl -X PUT localhost:4010/mock/members/member-test-5e0b9d4a-2c71-4f88-b1d3-acde0000000e \
  -H 'Content-Type: application/json' \
  -d '{"organization_id": "organization-test-0f1c7a52-6a4e-4d3b-9a27-acde00000002", "email_address": "erin@globex.example", "name": "Erin Evans", "roles": ["editor"]}'

# A forged webhook: the app answers 401, and the dashboard lists it as unsigned.
curl -i -X POST localhost:3000/webhooks/stytch -H 'Content-Type: application/json' \
  -H 'svix-id: msg_forged' -H "svix-timestamp: $(date +%s)" -H 'svix-signature: v1,Zm9yZ2Vk' \
  -d '{"action": "DELETE", "object_type": "member", "source": "DIRECT", "id": "member-test-5e0b9d4a-2c71-4f88-b1d3-acde0000000a"}'
```

Permit's Directory shows the synced users in each organization's tenant. The mock keeps its data in memory: restarting it brings the seed members back and syncs them again.

## Use your own Stytch project

You need a Stytch B2B project. Use its test environment first.

1. In `.env`, delete `COMPOSE_PROFILES` and `STYTCH_API_URL`, and set `STYTCH_PROJECT_ID` and `STYTCH_SECRET` from Stytch's dashboard (**Project settings > API keys**). The app calls test.stytch.com for a `project-test-` ID and api.stytch.com for a `project-live-` one.
2. Make the webhook port reachable from the internet. On your machine, a tunnel such as [ngrok](https://ngrok.com) does it: `ngrok http 3000`. Expose only that port: the dashboard (3001) lists your members.
3. In Stytch's dashboard, under **Webhooks**, add an endpoint with the URL `https://<your-host>/webhooks/stytch`, and subscribe it to the member and organization events (`*.member.*`, `*.organization.*`).
4. Copy the endpoint's signing secret (`whsec_…`) into `STYTCH_WEBHOOK_SECRET`.
5. Run `docker compose up --build`. Create or change a member in Stytch, or use the **Testing** tab of the endpoint in Stytch's dashboard, and watch the dashboard.

Members and organizations that existed before you added the endpoint reach Permit the next time they change. Keep the project secret and the signing secret in `.env`, which git ignores; never commit them.

## Run it in dev mode

```
pnpm install
pnpm setup-policy   # writes the policy, using PERMIT_API_KEY and PERMIT_API_URL from .env
docker compose up pdp
```

In `.env`, set `STYTCH_API_URL=http://localhost:4010` and `MOCK_STYTCH_WEBHOOK_URL=http://localhost:3000/webhooks/stytch`, then in two terminals:

```
pnpm dev            # the app; restarts on changes to src/
pnpm mock-stytch    # the mock Stytch
```

## Screenshots

Taken against a local Permit backend and PDP. Click an image for the full-size file.

| Bob gets `editor` in Stytch: Edit is Allowed                                                                                                    | Dave loses `stytch_admin` in Stytch: Edit and Delete are Denied                                                                                             |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [![Bob Baker now has the editor role, and Edit is Allowed for him](screenshots/role-granted-allowed.png)](screenshots/role-granted-allowed.png) | [![Dave Diaz now has only stytch_member, and Edit and Delete are Denied for him](screenshots/role-removed-denied.png)](screenshots/role-removed-denied.png) |

| A forged webhook is refused                                                                                                                                                  | The policy setup wrote, in Permit's Policy Editor                                                                                                                |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [![The latest delivery is unsigned, refused with an invalid signature, and nothing changed](screenshots/forged-webhook-refused.png)](screenshots/forged-webhook-refused.png) | [![Permit's Policy Editor: editor, Stytch admin and Stytch member roles on the document resource](screenshots/permit-policy.png)](screenshots/permit-policy.png) |

| The synced members in the Acme Inc tenant, in Permit's Directory                                                                                          |
| --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [![Permit's Directory for the Acme Inc tenant: Alice, Bob and Carol with their Stytch roles](screenshots/permit-users.png)](screenshots/permit-users.png) |

## Checks and tests

Lint (oxlint, oxfmt, strict TypeScript) and the unit tests:

```
pnpm lint
pnpm test
```

`pnpm fix` applies the fixes both tools can make. The unit tests cover the signature check (another secret, a changed body, missing headers, an old delivery), event parsing, every sync path against an in-memory Permit, the webhook and dashboard routes (401, 400, 502, ignored events), the Stytch client against the mock Stytch, the setup and the configuration.

The browser test (`e2e/smoke.spec.ts`, Playwright and Chromium at 1440×900) starts the app, the mock Stytch and a mock Permit (`e2e/mock-permit.ts`, which answers the API calls and the PDP's checks from the policy in `src/policy.ts`). It checks the four members' roles and decisions on the dashboard, grants and takes away a role through the mock Stytch, deletes a member, sends a forged webhook, and fails on any console error or failed request. It needs no Permit account and no Stytch account:

```
pnpm exec playwright install chromium
pnpm test:e2e
```

To run it against a real PDP instead, run setup against that environment, start a PDP for it, and set `PERMIT_API_KEY`, `PERMIT_API_URL` and `PERMIT_PDP_URL`. On a failure, `test-results/` holds a screenshot and a trace of each failed test; CI uploads them as an artifact.

CI runs the checks, a dependency audit, the Docker build and the browser test on every push and pull request that changes this folder (`.github/workflows/stytch-integration.yaml`).

## What changed from the original

[permitio/permit-stytch](https://github.com/permitio/permit-stytch) (last commit `b694b07`) was a JavaScript Express app with a `/sync-user` webhook; its other three routes were stubs. This version:

- **Verifies the signature over the raw body.** The original verified a re-serialized `JSON.stringify(req.body)`, which can differ from the bytes Stytch signed.
- **Takes the signing secret from one fixed variable**, `STYTCH_WEBHOOK_SECRET`. The original read the name of the environment variable holding the secret from a request header (`x-stytch-webhook-secret`), so a caller could choose any variable of the server's environment as the key.
- **Implements organization sync and the deletes**, which were stubs that never answered.
- **Fixes the user sync**: `tenant` was used before it was defined, the README's `create_tenants` parameter was read as `create_tenant`, and a `create_roles=false` query string turned role creation on.
- **Maps organizations to tenants and roles to roles always**, instead of the original's query string options (`role_assignment`, `create_roles`, `create_tenant`), and doesn't create Permit roles from Stytch roles: a role created that way has no permissions. Define the roles in Permit's policy instead.
- **Reads Stytch with `fetch`** instead of the Stytch SDK, so that `STYTCH_API_URL` can point at the mock, and adds the dashboard, the mock Stytch, the tests and Docker Compose.

## License

This folder is licensed under Apache-2.0, as the original repository was (see [LICENSE](LICENSE)); the rest of the repository is MIT.
