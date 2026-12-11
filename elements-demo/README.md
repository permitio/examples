# Permit Elements demo

A Next.js app that embeds three [Permit Elements](https://docs.permit.io/embeddable-uis/overview), Permit's embeddable access control UIs, and logs its users in to them with the `frontendOnly` method: the browser sends the user's JWT to Permit, which verifies it with the JWKS configured on the environment. No backend login route is involved. The [Embed Permit Elements](https://docs.permit.io/embeddable-uis/embedding-elements) page of the Permit docs walks through the same steps.

[![The User Management element embedded in the demo app as Alice, the admin: Bob, Carol and Alice with their roles, under the iframe code it was embedded with](screenshots/admin-user-management.png)](screenshots/admin-user-management.png)

## What it shows

- **User Management** (`/user-management`): the members of the tenant and their roles. Admins change editors' and viewers' roles, editors change viewers' roles (up to editor, never admin), viewers see the list. Access requests show up here: an admin picks the role to grant, then approves or denies.
- **Audit Logs** (`/audit-logs`): the PDP's decisions in the tenant. Only admins may read it.
- **Access Request** (`/access-request`): a user asks for more access; the request goes to the User Management element.
- **Checks with the local PDP**: each page asks the PDP what the demo user may do to a `document`. Change a user's role in User Management and check again, and the answer changes; each check is a decision the Audit Logs element lists.

Each page follows the steps of the docs page:

| Docs step                            | In this example                                                                                                                                                   |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Configure JWKS                    | Setup creates an RSA signing key and sets its public half as the environment's JWKS, with the issuer and audience pinned (`src/setup/jwks.ts`, `src/lib/jwt.ts`). |
| 2-4. Create and customize elements   | Setup creates the three elements through the Elements API, with their permission levels (`src/setup/elements.ts`).                                                |
| 5. Add the iframe                    | `src/components/ElementDemo.tsx` embeds `<embed URL>/<element>?envId=…&darkMode=…`, plus `&tenantKey=…` for the Access Request (`src/lib/elements.ts`).           |
| 6. Install permit-js                 | `@permitio/permit-js` in `package.json`.                                                                                                                          |
| 7. Log the user in with frontendOnly | `loginToElements` in `src/lib/elements-login.ts` calls `permit.elements.login()` with `LoginMethod.frontendOnly`, the user's JWT, the tenant and the `envId`.     |
| 8. Log the user out                  | The **Log out** button calls `permit.elements.logout()`.                                                                                                          |

In your app the user's JWT comes from your identity provider. Here, `POST /api/auth/jwt` stands in for one: it signs a JWT for a demo user with the key setup created. It asks for no credentials, so anyone who reaches the app can log in to the Elements as any demo user, Alice the admin included. Compose publishes the app and the PDP on 127.0.0.1 only; don't expose the app on a network.

## The demo users

All three are in the `default` tenant. Pick one at the top of each element page.

| User                | Role   | What to try                                                                                    |
| ------------------- | ------ | ---------------------------------------------------------------------------------------------- |
| `alice@example.com` | admin  | Change Bob's or Carol's role in User Management; approve Carol's request; read the Audit Logs. |
| `bob@example.com`   | editor | Make Carol an editor in User Management (not an admin). The Audit Logs element refuses him.    |
| `carol@example.com` | viewer | See the members; ask for access in Access Request, then approve it as Alice, as an editor.     |

The policy: `admin` may `read`, `update` and `delete` a `document`, `editor` may `read` and `update` it, `viewer` may `read` it.

Picking a demo user loads a new page, which has no Elements session yet. On the same page, a new user could log in only after `permit.elements.logout()` ends the previous session, and permit-js 0.7.0 takes 10 seconds to do that in Chromium: it waits for its logout iframe to load, and Chromium fires no load event for the logout's empty (204) answer. For the same reason, **Log in again** right after **Log out** can take up to 10 seconds. Moving between the element pages as the same user keeps the session (`loginToElements` in `src/lib/elements-login.ts`).

## Run it with Docker Compose

Requirements: Docker with Compose, and a Permit environment made for this example. Setup replaces the environment's JWKS config and adds a resource, three roles, a tenant and three users, so use a fresh one.

1. Copy `.env.example` to `.env` and set `PERMIT_API_KEY` to the environment's API key (Settings > API Keys in Permit).
2. Start it: `docker compose up --build`
3. Open http://localhost:3000.

Compose starts three services:

- **`pdp`**: Permit's policy decision point (`permitio/pdp-v2`), on http://localhost:7766. The permission checks go to it, and it sends its decision logs to Permit.
- **`setup`**: runs once and exits. It creates the JWT signing key (kept in the `signing-key` volume) and sets its JWKS on the environment, writes the policy, the tenant and the demo users with their roles, and creates or updates the three Elements. It is safe to run again: the key is kept, and the API calls are upserts. A role that already exists keeps its permissions. If the environment had a JWKS config of its own, setup says what it replaced.
- **`app`**: the Next.js app, on http://localhost:3000, started once setup has finished and the PDP is healthy. It reads the signing key from the same volume.

`APP_PORT` and `PDP_PORT` in `.env` change the host ports. `docker compose down -v` also deletes the signing key; the next setup creates a new one and replaces the JWKS.

### Another Permit deployment

By default the Elements load from Permit's cloud (`https://embed.permit.io`), and permit-js logs in at `https://api.permit.io`. For another deployment, set `PERMIT_API_URL` to its API URL as the containers reach it, `PERMIT_ELEMENTS_API_URL` to the same API as the browser reaches it, and `PERMIT_ELEMENTS_URL` to where it serves the Elements. For a Permit backend on your machine, for example, `PERMIT_API_URL=http://host.docker.internal:8000` and `PERMIT_ELEMENTS_API_URL=http://localhost:8000`. The app passes `PERMIT_ELEMENTS_API_URL` to `permit.elements.login()` as `permitApiUrl`.

## Run it in dev mode

Requirements: Node 24 (see `.nvmrc`), pnpm (through Corepack), and Docker for the PDP.

1. Install: `corepack enable && pnpm install --frozen-lockfile`
2. Copy `.env.example` to `.env` and set `PERMIT_API_KEY`. In dev mode the app runs on your machine, so `PERMIT_API_URL` must be reachable from it (`http://localhost:8000` for a local backend, not `host.docker.internal`).
3. Start the PDP: `docker compose up -d pdp`
4. Run setup: `pnpm demo:setup`. It keeps the signing key in `data/jwt-signing-key.json`, ignored by git.
5. Start the app: `pnpm dev`, then open http://localhost:3000.

## Where the application asks Permit

| Route or step              | What it asks Permit                                                                                  |
| -------------------------- | ---------------------------------------------------------------------------------------------------- |
| Each element page          | Reads the environment id from the API key, for the login's `envId` and the iframe URL                |
| Browser, each element page | `permit.elements.login()` with `frontendOnly`, then the element iframe                               |
| `GET /api/permissions`     | A bulk check of `read`, `update` and `delete` on `document` in the `default` tenant, through the PDP |
| `POST /api/auth/jwt`       | Nothing: it signs a demo user's JWT with the app's key, as an identity provider would                |

Both API routes answer 400 for a user who is not a demo user. `/api/permissions` answers 502 when the PDP does not answer; `/api/auth/jwt` answers 500 when setup has not created the signing key.

## Files

- `scripts/setup.ts` and `src/setup/`: the setup: the JWKS (`jwks.ts`), the policy and demo users (`seed.ts`), and the Elements (`elements.ts`).
- `src/lib/jwt.ts`: the signing key, its JWKS, and the user JWTs.
- `src/lib/elements-login.ts`: the frontendOnly login and logout with permit-js.
- `src/lib/permit.ts`: the Permit SDK client and the PDP checks.
- `src/lib/personas.ts`: the demo users, roles and permissions.
- `src/components/ElementDemo.tsx`: one element page's steps, and the iframe.
- `e2e/`: the browser test and the Permit stand-in it runs against (see [Tests in the browser](#tests-in-the-browser)).

## Screenshots

Taken against a local Permit, at 1440×900 with a device scale factor of 2 (2880×1800 files).

The page as Alice, with her JWT and the JWKS that verifies it:

![The User Management page as Alice: the demo user picker, and her JWT's header and claims](screenshots/admin-login-steps.png)

User Management as Alice, who may change Bob's and Carol's roles but not her own:

![The User Management element as Alice](screenshots/admin-user-management.png)

User Management as Bob, who may change only Carol's role:

![The User Management element as Bob, with Bob's and Alice's roles locked](screenshots/editor-user-management.png)

Access Request as Carol:

![The Access Request element as Carol, with its Request Access button](screenshots/viewer-access-request.png)

Carol's request in User Management, as Alice reviews it with the editor role picked:

![Carol's access request in the User Management element, with Approve and Deny](screenshots/admin-review-access-request.png)

Audit Logs as Alice. It is empty here: the local Permit these were taken against does not run the service that stores the PDP's decision logs.

![The Audit Logs element as Alice, with no events](screenshots/admin-audit-logs.png)

Audit Logs as Bob, which the element refuses:

![The Audit Logs element refusing Bob](screenshots/editor-audit-logs-refused.png)

User Management in dark mode, which the iframe follows with `darkMode=true`:

![The User Management element in dark mode](screenshots/admin-user-management-dark.png)

## Checks

Lint (oxlint, oxfmt, strict TypeScript) and test:

```
pnpm lint
pnpm test
```

`pnpm fix` applies the fixes both tools can make. Comments wrap at 100 columns: oxfmt rewraps JSDoc comments, and a local oxlint rule, `tools/comment-width.ts`, rewraps `//` comments.

The tests sign and verify real JWTs, run each API route with the Permit SDK's client replaced by a fake, and run the setup steps against a fake HTTP client.

### Tests in the browser

`pnpm test:e2e` builds the app, starts its standalone server on http://localhost:4310, and opens every element page as each demo user in Chromium with Playwright (`e2e/pages.spec.ts`). It needs no Permit account: `e2e/permit-stub.ts`, on port 4311, stands in for Permit and the PDP. It creates the signing key, answers the API key's environment, the frontendOnly login (verifying the JWT with that key) and the bulk check (from `e2e/fixtures/pdp-decisions.json`), and serves a placeholder for each element's iframe. Setup does not run. A page fails the test when it loses its login, its iframe URL or the PDP answers the user's role should get, or when the browser logs an error or a request fails. Install Chromium once first with `pnpm exec playwright install chromium`.

The stub's iframes are placeholders, so what the Elements themselves show is not tested; check that against a Permit environment, as in [Screenshots](#screenshots).

CI runs the unit tests, the browser test, a dependency audit and both Docker builds on every push and pull request that changes this folder (`.github/workflows/elements-demo.yaml`). A failed browser test uploads its report, traces and screenshots as the `elements-demo-e2e` artifact. Install the repository's prek hooks to run the same checks before each commit (see the [repository README](../README.md)).

## License

MIT. See the [repository's LICENSE](../LICENSE).
