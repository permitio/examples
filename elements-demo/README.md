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

To try it with a real identity provider, users can also sign in with Auth0, or any other OpenID Connect provider, next to the demo users. It is off until you configure it: see [Sign in with Auth0](#sign-in-with-auth0).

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

## Sign in with Auth0

With `OIDC_ISSUER` and `OIDC_CLIENT_ID` set, each element page offers a fourth choice next to the demo users, **Your account (OIDC)**. It signs you in at the provider and logs you in to the Elements with the provider's ID token, the way your own app would:

1. The browser signs in with the authorization code flow and PKCE, as a public client (no client secret), and gets an ID token (`src/lib/oidc-browser.ts`, with [oauth4webapi](https://github.com/panva/oauth4webapi)). The provider sends it back to `/auth/callback`.
2. The callback sends the ID token to `POST /api/auth/oidc/sync`. The server verifies it with the provider's keys and syncs the user to Permit: the user key is the token's `sub`, with the email and name from its claims. A user with no role in the `default` tenant gets `viewer`; a user who has one keeps it, so a role Alice gives in User Management stays (`src/lib/oidc-user.ts`).
3. The page calls `permit.elements.login()` with `frontendOnly` and the ID token, as it does for the demo users. Permit verifies it with the environment's JWKS: setup adds the provider's signing keys to it, and pins the provider's issuer and your client ID as the audience, next to the app's own key, issuer and audience.

**Sign out** ends the Elements session, then the provider's (through its `end_session_endpoint`, when it publishes one), and comes back to the home page.

### Set up Auth0

1. In the Auth0 dashboard, **Applications > Applications > Create Application**, type **Single Page Application**.
2. In its **Settings**, set the app's URLs (with `APP_PORT`'s port, if you changed it), then save:
   - **Allowed Callback URLs**: `http://localhost:3000/auth/callback`
   - **Allowed Logout URLs**: `http://localhost:3000/`
   - **Allowed Web Origins**: `http://localhost:3000` (the browser exchanges the code at Auth0's token endpoint).
3. In `.env`, set `OIDC_ISSUER` to `https://<the application's Domain>/`, with the trailing slash (it must match the `iss` of Auth0's tokens exactly; setup stops and names the right value if it doesn't), and `OIDC_CLIENT_ID` to the application's **Client ID**.
4. Run setup again, so the environment's JWKS gets Auth0's keys: `docker compose up --build` (or `pnpm demo:setup` in dev mode).
5. Open an element page, pick **Your account (OIDC)** and **Sign in with OIDC**. Your Auth0 user gets the viewer role; sign in as Alice to change it.

Auth0 publishes an `end_session_endpoint` only when the tenant's RP-Initiated Logout End Session Endpoint Discovery setting is on (**Settings > Advanced**). Without it, **Sign out** ends the app's session and the Elements session, but not Auth0's, so the next sign-in may not ask for your password.

### Another OIDC provider

The sign-in is standard OpenID Connect, so any provider that supports the authorization code flow with PKCE for a public client works the same way: Keycloak, Okta, Microsoft Entra ID, Google and others. Register the same three URLs, then set `OIDC_ISSUER` to the provider's issuer and `OIDC_CLIENT_ID` to the client ID. The browser reads the provider's discovery document under the issuer, so the provider must allow your origin (CORS) on it and on its token endpoint.

The server and setup fetch the provider's signing keys from the discovery document's `jwks_uri`. For a provider on your machine, which the containers can't reach at the issuer's `localhost` URL, set `OIDC_JWKS_URL` to where they can, for example `http://host.docker.internal:8080/realms/<realm>/protocol/openid-connect/certs` for a Keycloak on port 8080.

Setup copies the provider's keys into the environment's JWKS, because Permit fetches a JWKS URL only over HTTPS, which a local provider doesn't have. When your provider rotates its signing keys, run setup again.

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
| `POST /api/auth/oidc/sync` | Syncs the user of a verified ID token to Permit, and gives a user with no role the `viewer` role     |

Both API routes answer 400 for a user who is not a demo user. `/api/permissions` also takes a signed-in OIDC user's ID token as a bearer token, and checks for its `sub`; it and `/api/auth/oidc/sync` answer 401 to a token the provider did not issue to the app, and 404 when OIDC sign-in is not configured. `/api/auth/oidc/sync` answers 502 when Permit does not take the user. `/api/permissions` answers 502 when the PDP does not answer; `/api/auth/jwt` answers 500 when setup has not created the signing key.

## Files

- `scripts/setup.ts` and `src/setup/`: the setup: the JWKS (`jwks.ts`), the policy and demo users (`seed.ts`), and the Elements (`elements.ts`).
- `src/lib/jwt.ts`: the signing key, its JWKS, and the user JWTs.
- `src/lib/elements-login.ts`: the frontendOnly login and logout with permit-js.
- `src/lib/oidc-browser.ts`, `src/lib/oidc-server.ts` and `src/lib/oidc-user.ts`: the OIDC sign-in in the browser, the ID token's verification on the server, and the user's sync to Permit. `src/components/OidcCallback.tsx` is the callback page.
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

Signing in with OIDC, here with Keycloak as the provider: the **Your account (OIDC)** choice, before sign-in:

![The User Management page with the Your account (OIDC) choice picked, before sign-in](screenshots/oidc-sign-in-prompt.png)

After sign-in, the provider's ID token is the JWT the page logs in to the Elements with:

![The ID token's header and claims, issued by Keycloak to the elements-demo client](screenshots/oidc-signed-in-steps.png)

User Management as the signed-in user, whom the sync made a viewer:

![The User Management element as Dana, a viewer, with the demo users and herself](screenshots/oidc-viewer-user-management.png)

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

The tests sign and verify real JWTs, run the OIDC sign-in (PKCE, state, nonce and the code exchange) against a fake provider at the fetch boundary, run each API route with the Permit SDK's client replaced by a fake, and run the setup steps against a fake HTTP client.

### Tests in the browser

`pnpm test:e2e` builds the app, starts its standalone server on http://localhost:4310, and opens every element page as each demo user in Chromium with Playwright (`e2e/pages.spec.ts`). It needs no Permit account: `e2e/permit-stub.ts`, on port 4311, stands in for Permit and the PDP, and `e2e/oidc-stub.ts`, on port 4312, for an OIDC provider such as Auth0. The Permit stub creates the signing key, answers the API key's environment, the frontendOnly login (verifying the JWT with that key) and the bulk check (from `e2e/fixtures/pdp-decisions.json`), and serves a placeholder for each element's iframe. It also answers the user sync, and verifies an ID token from the OIDC stub at the frontendOnly login. Setup does not run. `e2e/oidc.spec.ts` signs in at the OIDC stub's sign-in page, and checks that the app synced the user with the viewer role, that the Elements login, the iframe and the PDP checks follow, and that **Sign out** ends the session. A page fails the test when it loses its login, its iframe URL or the PDP answers the user's role should get, or when the browser logs an error or a request fails. Install Chromium once first with `pnpm exec playwright install chromium`.

The stub's iframes are placeholders, so what the Elements themselves show is not tested; check that against a Permit environment, as in [Screenshots](#screenshots).

CI runs the unit tests, the browser test, a dependency audit and both Docker builds on every push and pull request that changes this folder (`.github/workflows/elements-demo.yaml`). A failed browser test uploads its report, traces and screenshots as the `elements-demo-e2e` artifact. Install the repository's prek hooks to run the same checks before each commit (see the [repository README](../README.md)).

## License

MIT. See the [repository's LICENSE](../LICENSE).
