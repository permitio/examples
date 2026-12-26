# Permit Elements demo

A Next.js app that embeds all five kinds of [Permit Elements](https://docs.permit.io/embeddable-uis/overview), Permit's embeddable access control UIs, with the Elements SDK ([`@permitio/permit-js`](https://www.npmjs.com/package/@permitio/permit-js)) 1.0. You pick the user, the tenant and the [login method](https://docs.permit.io/embeddable-uis/element-login), and each page shows the code it runs. The [Embed Permit Elements](https://docs.permit.io/embeddable-uis/embedding-elements) page of the Permit docs walks through the same steps.

[![The User Management element as Alice, the admin: Bob, Carol and Alice with their roles](screenshots/admin-user-management.png)](screenshots/admin-user-management.png)

## What it shows

- **User Management** (`/user-management`): the members of the tenant and their roles. Admins change editors' and viewers' roles, editors change viewers' roles (up to editor, never admin), viewers see the list. Admins and editors can add a user here. Access requests show up here too: an admin picks the role to grant, then approves or denies.
- **Audit Logs** (`/audit-logs`): the PDP's decisions in the tenant. Only admins may read it.
- **Access Request** (`/access-request`): a user asks for more access; the request goes to the User Management element.
- **Access to one document**: the **One document** choice on these two pages is about the roles on one resource instance, `document:handbook` in the default tenant, in place of the roles in the tenant. Both elements get the document's key as `resourceInstanceKey`, and Access Request also gets `resourceKey`.
- **Operation Approval** (`/operation-approval`): a user asks for one operation, here to delete a document. The app's server first prepares the approval and names its reviewer, an admin of the tenant (`src/app/api/approvals/route.ts`).
- **Approval Management** (`/approval-management`): the reviewer approves or denies. An approval gives the user the `_Approved_` role on it, whose `operate` permission your server checks before it does the operation. The demo stops at the approval: it deletes nothing.
- **Checks with the local PDP**: each page asks the PDP what the demo user may do to a `document`. Change a user's role in User Management and check again, and the answer changes; each check is a decision the Audit Logs element lists.
- **Another tenant**: a user can have another role in each tenant. Picking a tenant calls `login()` again, which replaces the session.
- **Log out**, also **after a reload** (`/logout`): `logout()` with the `envId` ends the session that an earlier page opened.
- **An invitation** (`/invite`): the page that an invitation links to, where the invited user accepts it with `approve()`.
- **Errors**: when a login or an approval fails, the page shows the error's `code`, `status`, `message` and `detail`, and what to do about it. The home page links errors to try.
- **Dark mode**: the elements follow the page's theme.

The files in `src/elements/` are what you would write in your own app. The pages show them as they are:

| File                 | What it does                                                                                                         |
| -------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `login/*.ts`         | `login()`, one file for each login method.                                                                           |
| `MountedElement.tsx` | `mount()`: the Elements SDK adds the element's iframe to a container of the page.                                    |
| `ElementIframe.tsx`  | `elementUrl()`: the page renders the iframe itself. Not for the private browser method, whose token needs `mount()`. |
| `sign-out.ts`        | `logout()`, and the end of the app's own session.                                                                    |
| `invitation.ts`      | `approve()`, and what to tell the user when it fails.                                                                |
| `errors.ts`          | What a developer can do about each error `code`.                                                                     |

`src/lib/shown-element.ts` says which options each element gets: `element`, `tenantKey`, `resourceKey` and `resourceInstanceKey`.

The app logs in once for all its element pages (`src/components/ElementsSession.tsx`, in the layout of the pages), and again when you pick another user, tenant or login method. Next to the result of the login, the page shows `permit.elements.isConnected`.

Setup does the part that needs no browser code: it sets the environment's JWKS (`src/setup/jwks.ts`) and creates the elements with their permission levels (`src/setup/elements.ts`).

In your app the user's JWT comes from your identity provider. Here, `POST /api/auth/jwt` stands in for one: it signs a JWT for a demo user with the key setup created. It asks for no credentials, so anyone who reaches the app can log in to the Elements as any demo user, Alice the admin included. Compose publishes the app and the PDP on 127.0.0.1 only; don't expose the app on a network.

## The login methods

Pick one at the top of each element page, or on the home page. The page shows the server and browser code of the one you pick.

| Method          | Address                          | How Permit learns who the user is                                                                                                                               |
| --------------- | -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cookie          | `?method=cookie`                 | The Elements SDK opens the app's login route in a hidden iframe. The route reads the app's session cookie and redirects the iframe to Permit.                   |
| Bearer token    | `?method=bearer`                 | The Elements SDK posts to the login route with the user's JWT in `Authorization: Bearer`, and opens the login URL the route answers.                            |
| Custom header   | `?method=header`                 | The same, with the JWT in the `X-Demo-Session` header.                                                                                                          |
| Frontend only   | `?method=frontendOnly`           | The browser sends the user's JWT to Permit, which verifies it with the JWKS configured on the environment. The app's server is not involved.                    |
| Private browser | `?method=supportsPrivateBrowser` | The Elements SDK posts to a second login route with the user's JWT in `Authorization: Bearer`. The route answers a token, which `mount()` gives to the element. |

The login route is `src/app/api/elements/login/route.ts`; the private browser method has `src/app/api/elements/login/private/route.ts`. It verifies the user's JWT, checks that the user may open the tenant the browser asks for, and calls `permit.elements.loginAs()` of the `permitio` SDK with the API key. In this demo all methods carry the same JWT, so you can compare them; in your app, the route reads the session or token your server already uses. For the cookie method, `POST /api/auth/session` stands in for your sign-in: it keeps the JWT in an `HttpOnly` session cookie.

Permit refuses the login of a user it doesn't know, or who has no role in the tenant. `loginAs()` doesn't throw then: its answer has an `error`, and a `redirect_url` that opens Permit's error page. The route passes that URL on, so `permit.elements.login()` rejects with the reason and the page shows it. When the route itself refuses, the error has the route's `status`. The cookie method opens the route in an iframe, which gives the Elements SDK no status: it rejects with `INVALID_RESPONSE`.

Use the private browser method when your users' browsers refuse Permit's cookie. `mount()` gives the login's token to each element, so one login serves all of them. The page keeps the token in memory only: after a reload it logs in again. A refused login has no token. The route answers 403 then, and the app's log has the reason.

To try it with a real identity provider, users can also sign in with Auth0, or any other OpenID Connect provider, next to the demo users. It is off until you configure it: see [Sign in with Auth0](#sign-in-with-auth0).

## The demo users

Pick one at the top of each element page. The tenants are `default` ("Default Tenant") and `east` ("East Office").

| User                 | Role in `default`             | Role in `east` | What to try                                                                                                                                                                                     |
| -------------------- | ----------------------------- | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `alice@example.com`  | admin                         | viewer         | Change Bob's or Carol's role in User Management; read the Audit Logs; decide in Approval Management.                                                                                            |
| `bob@example.com`    | editor                        | admin          | Make Carol an editor (not an admin). The Audit Logs element refuses him, but not in `east`.                                                                                                     |
| `carol@example.com`  | viewer                        | none           | Ask for access in Access Request, then as Alice pick Editor and approve it. Do the same for **One document**. Ask to delete a document in Operation Approval. Pick East Office: she is refused. |
| `erin@example.com`   | viewer, once she has accepted | none           | Log in before and after she accepts her invitation.                                                                                                                                             |
| `olivia@example.com` | viewer                        | none           | Nothing: her JWT has expired, so every login is refused.                                                                                                                                        |

An access request asks for the lowest role, which Carol has already, so nothing changes unless Alice picks another one.

The tabs of a browser share one Elements session, except with the private browser method: once you log in as another user in a second tab, the first tab shows that user's elements too. To be two users at the same time, use two browser profiles.

Setup invites Erin and prints the link of her invitation, `/invite?invite_code=…`. In your app, the User Management element sends such links by email when its **Email Notification** is on. Permit accepts the invitation only from a user whose JWT has the invited email address, with `email_verified`.

The policy: `admin` may `read`, `update` and `delete` a `document`, `editor` may `read` and `update` it, `viewer` may `read` it. On one document there are two more roles: its `owner`, the admin of the tenant, manages its `contributor`s.

## Run it with Docker Compose

Requirements: Docker with Compose, and a Permit environment made for this example. Setup replaces the environment's JWKS config and adds a resource with two roles of its own, three roles, two tenants with a document each, and five users, one of them invited, so use a fresh one.

1. Copy `.env.example` to `.env` and set `PERMIT_API_KEY` to the environment's API key (Settings > API Keys in Permit).
2. Start it: `docker compose up --build`
3. Open http://localhost:3000.

Compose starts three services:

- **`pdp`**: Permit's policy decision point (`permitio/pdp-v2`), on http://localhost:7766. The permission checks go to it, and it sends its decision logs to Permit.
- **`setup`**: runs once and exits. It creates the JWT signing key (kept in the `signing-key` volume) and sets its JWKS on the environment, writes the policy, the tenants with their documents and the demo users with their roles, creates or updates the Elements, and invites Erin. It is safe to run again: the key and the invitation are kept, and the other API calls are upserts. A role that already exists keeps its permissions. If the environment had a JWKS config of its own, setup says what it replaced.
- **`app`**: the Next.js app, on http://localhost:3000, started once setup has finished and the PDP is healthy. It reads the signing key from the same volume.

`APP_PORT` and `PDP_PORT` in `.env` change the host ports. `docker compose down -v` also deletes the signing key; the next setup creates a new one and replaces the JWKS.

### Another Permit deployment

By default the Elements load from Permit's cloud (`https://embed.permit.io`), and the Elements SDK logs in at `https://api.permit.io`. For another deployment, set all three addresses: `PERMIT_API_URL`, its API URL as the containers reach it (for a Permit backend on your machine, `http://host.docker.internal:8000`), `PERMIT_ELEMENTS_API_URL`, the same API as the browser reaches it (`http://localhost:8000`), and `PERMIT_ELEMENTS_URL`, where it serves the Elements. Without `PERMIT_ELEMENTS_API_URL`, the browser uses `PERMIT_API_URL`. The app keeps the two browser addresses in one object, `deployment`, and passes it to every call of the Elements SDK (`deploymentSettings` in `src/lib/env.ts`). When only one of the two is your deployment's, `login()` says that `permitApiUrl` (`PERMIT_ELEMENTS_API_URL`) and `embedUrl` (`PERMIT_ELEMENTS_URL`) must name one deployment. Don't set `PERMIT_ELEMENTS_URL` to `https://embed.permit.io` for such an API: the Elements SDK then takes it for a proxy to the cloud, and the login fails later with `INVALID_RESPONSE`, whose message gives several possible causes. With the private browser method the login succeeds, but the element loads from the cloud.

## Sign in with Auth0

With `OIDC_ISSUER` and `OIDC_CLIENT_ID` set, each element page offers one more choice next to the demo users, **Your account (OIDC)**. It signs you in at the provider and logs you in to the Elements with the provider's ID token, the way your own app would:

1. The browser signs in with the authorization code flow and PKCE, as a public client (no client secret), and gets an ID token (`src/lib/oidc-browser.ts`, with [oauth4webapi](https://github.com/panva/oauth4webapi)). The provider sends it back to `/auth/callback`.
2. The callback sends the ID token to `POST /api/auth/oidc/sync`. The server verifies it with the provider's keys and syncs the user to Permit: the user key is the token's `sub`, with the email and name from its claims. A user with no role in the `default` tenant gets `viewer`; a user who has one keeps it, so a role Alice gives in User Management stays (`src/lib/oidc-user.ts`).
3. The page calls `permit.elements.login()` with the ID token in place of a demo user's JWT. With `frontendOnly`, Permit verifies it with the environment's JWKS: setup adds the provider's signing keys to it, and pins the provider's issuer and your client ID as the audience, next to the app's own key, issuer and audience. With the other login methods, the app's server verifies it with the provider's keys.

**Sign out** ends the Elements session and the app's, then the provider's (through its `end_session_endpoint`, when it publishes one), and comes back to the home page.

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

| Route or step                      | What it asks Permit                                                                                      |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Each page with the Elements SDK    | Reads the environment id from the API key, for the `envId` of the calls                                  |
| Browser, the element pages         | `permit.elements.login()` with the picked method, then the element                                       |
| Browser, **Log out**               | `permit.elements.logout()`                                                                               |
| Browser, `/invite`                 | `permit.elements.approve()`                                                                              |
| `/api/elements/login`              | An Elements login for the signed-in user in the picked tenant, with `permit.elements.loginAs()`          |
| `POST /api/elements/login/private` | The same, for the private browser method: it answers the element's token                                 |
| `POST /api/approvals`              | Gives an admin of the tenant the `_Reviewer_` role on a new approval, for the Operation Approval element |
| `GET /api/permissions`             | A bulk check of `read`, `update` and `delete` on `document` in the picked tenant, through the PDP        |
| `POST /api/auth/jwt`               | Nothing: it signs a demo user's JWT with the app's key, as an identity provider would                    |
| `/api/auth/session`                | Nothing: it keeps the user's JWT in the app's session cookie, for the cookie login, or deletes it        |
| `POST /api/auth/oidc/sync`         | Syncs the user of a verified ID token to Permit, and gives a user with no role the `viewer` role         |

`/api/auth/jwt` and `/api/permissions` answer 400 for a user who is not a demo user, and `/api/permissions` also for an unknown tenant. `/api/permissions` also takes a signed-in OIDC user's ID token as a bearer token, and checks for its `sub`; it and `/api/auth/oidc/sync` answer 401 to a token the provider did not issue to the app, and 404 when OIDC sign-in is not configured. `/api/auth/oidc/sync` answers 502 when Permit does not take the user. `/api/permissions` answers 502 when the PDP does not answer; `/api/auth/jwt` answers 500 when setup has not created the signing key. `/api/auth/session` and both login routes answer 401 to a missing, expired or forged JWT; the login routes answer 403 for a tenant that is not of the user, and 502 when Permit gives no login.

## Files

- `src/elements/`: every call of the Elements SDK (see [What it shows](#what-it-shows)). `src/lib/sources.ts` imports these files as text for the pages.
- `src/components/ElementsSession.tsx`: the one login of the element pages, and the logout.
- `src/components/ElementPage.tsx`, `LogoutPage.tsx` and `InvitePage.tsx`: the pages. `ErrorPanel.tsx` shows an error of the Elements SDK.
- `src/lib/selection.ts`: the user, tenant, login method and scope in the address of a page.
- `scripts/setup.ts` and `src/setup/`: the setup: the JWKS (`jwks.ts`), the policy, tenants and demo users (`seed.ts`), the Elements (`elements.ts`), and Erin's invitation (`invitation.ts`).
- `src/lib/jwt.ts`: the signing key, its JWKS, and the user JWTs.
- `src/app/api/elements/login/route.ts`: the login route of the cookie, bearer and header methods.
- `src/app/api/elements/login/private/route.ts`: the login route of the private browser method.
- `src/app/api/approvals/route.ts`: prepares an approval for the Operation Approval element.
- `src/lib/elements-server.ts`: the login both routes ask Permit for, and the check of the user and tenant.
- `src/lib/app-session.ts`: finds the user a JWT names, for those routes.
- `src/lib/oidc-browser.ts`, `src/lib/oidc-server.ts` and `src/lib/oidc-user.ts`: the OIDC sign-in in the browser, the ID token's verification on the server, and the user's sync to Permit. `src/components/OidcCallback.tsx` is the callback page.
- `src/lib/permit.ts`: the Permit SDK client and the PDP checks.
- `src/lib/personas.ts`: the demo users, tenants, documents, roles and permissions.
- `e2e/`: the browser test and the stand-ins it runs against (see [Tests in the browser](#tests-in-the-browser)).

## Screenshots

The elements, taken against a local Permit with a device scale factor of 2. Most are from before the demo had Erin, Olivia, the second tenant and the form to add a user.

User Management as Alice, who may change Bob's and Carol's roles but not her own:

![The User Management element as Alice](screenshots/admin-user-management.png)

User Management as Bob, who may change only Carol's role:

![The User Management element as Bob, with Bob's and Alice's roles locked](screenshots/editor-user-management.png)

Access Request as Carol:

![The Access Request element as Carol, with its Request Access button](screenshots/viewer-access-request.png)

Carol's request in User Management, as Alice reviews it with the editor role picked:

![Carol's access request in the User Management element, with Approve and Deny](screenshots/admin-review-access-request.png)

Operation Approval as Carol, who wants to delete a document:

![The Operation Approval element as Carol, with her reason and the Request Approval button](screenshots/viewer-operation-approval.png)

Her request in Approval Management, as Alice sees it:

![Carol's request in the Approval Management element, with Approve and Deny](screenshots/admin-approval-management.png)

Audit Logs as Alice. It is empty here: the local Permit these were taken against does not run the service that stores the PDP's decision logs.

![The Audit Logs element as Alice, with no events](screenshots/admin-audit-logs.png)

User Management as Dana, who signed in with OIDC (here Keycloak) and whom the sync made a viewer:

![The User Management element as Dana, a viewer, with the demo users and herself](screenshots/oidc-viewer-user-management.png)

Audit Logs as Bob, which the element refuses:

![The Audit Logs element refusing Bob](screenshots/editor-audit-logs-refused.png)

User Management in dark mode:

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

`pnpm test:e2e` builds the app, starts its standalone server on http://localhost:4310, and opens it in Chromium, Firefox and WebKit with Playwright. It needs no Permit account; three stand-ins play the other parts:

- `e2e/permit-stub.ts`, on port 4311, for Permit's API and the PDP. It creates the signing key, and answers the API key's environment, the logins, the logout, the user sync, the invitations, the reviewers of approvals and the bulk check. It logs users in and out the way Permit does: with a one-time token, a session cookie, the error page's URL for a user it refuses, and a logout page that tells the Elements SDK that the session has ended.
- `e2e/embed-stub.ts`, on port 4313, for the site that serves the Elements: a placeholder for each element, which shows whose session the browser has or whose token the page gave it, and the error page.
- `e2e/oidc-stub.ts`, on port 4312, for an OIDC provider such as Auth0.

Setup does not run. The tests:

- `e2e/login-methods.spec.ts` logs in with each login method, and checks how the JWT was sent and that the element has the user's session. With the private browser method, it gets one without a cookie, on the next page and in dark mode too.
- `e2e/session.spec.ts` logs out, also after a reload, a refused login and a logout that failed, switches the tenant, reads `isConnected`, and checks that one login serves all element pages, with `mount()` and with `elementUrl()`.
- `e2e/invitation.spec.ts` accepts an invitation, and is refused with 400, 401, 403, 404 and 422.
- `e2e/errors.spec.ts` checks what the error panel shows for refused logins, Permit's error page included.
- `e2e/pages.spec.ts` opens every element page as Alice, Bob and Carol, and checks the iframe's address, the PDP's answers, access to one document, the approval of an operation, dark mode, and that the pages fit a phone.
- `e2e/oidc.spec.ts` signs in at the OIDC stub's sign-in page, and checks that the app synced the user with the viewer role, that the Elements login, the iframe and the PDP checks follow, and that **Sign out** ends the session.

A test also fails when the browser logs an error or a request fails. Install the browsers once first with `pnpm exec playwright install chromium firefox webkit`.

The app, the API and the embed all run on `localhost` over plain HTTP, so the tests don't cover how a browser treats the session cookie when Permit is on another site. The Elements are placeholders, so what they show themselves is not tested either. Check both against a Permit environment.

CI runs the unit tests, the browser test, a dependency audit and both Docker builds on every push and pull request that changes this folder (`.github/workflows/elements-demo.yaml`). A failed browser test uploads its report, traces and screenshots as the `elements-demo-e2e` artifact. Install the repository's prek hooks to run the same checks before each commit (see the [repository README](../README.md)).

## License

MIT. See the [repository's LICENSE](../LICENSE).
