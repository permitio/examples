# Cognito and Permit.io

An app that signs users in with [Amazon Cognito](https://aws.amazon.com/cognito/) and asks [Permit.io](https://www.permit.io) which of two actions each user may take. It is the demo app of Permit's [Cognito integration guide](https://docs.permit.io/authentication/cognito/cognito-demo-app).

[![The app signed in as an admin: Permit allows say and wave, and both POST /api/hello/say and /api/hello/wave answer 200](screenshots/admin-actions.png)](screenshots/admin-actions.png)

- Cognito handles sign-up and sign-in: the page sends the user to the user pool's login page with the authorization code flow and PKCE, and exchanges the code for tokens in the browser, without a client secret.
- The Express backend verifies the Cognito tokens with [`aws-jwt-verify`](https://github.com/awslabs/aws-jwt-verify), syncs each user to Permit, and asks Permit before every action. Each client IP gets 300 requests a minute ([`express-rate-limit`](https://github.com/express-rate-limit/express-rate-limit)), past which the app answers 429.
- Permit's policy: a resource `hello` with the actions `say` and `wave`, and two roles. `admin` may say and wave; `viewer` may only wave.

It started from [sashee/cognito-auth-example](https://github.com/sashee/cognito-auth-example) and the article [How to add Cognito login to a website](https://advancedweb.hu/how-to-add-cognito-login-to-a-website/).

## What's in it

- **The app** (`src/`, `public/`): an Express server on http://localhost:3000 that serves the demo page and its API.
- **A local PDP** (`permitio/pdp-v2`), connected to your Permit environment, which makes the decisions.
- **`setup`**: a one-shot service that writes the `hello` resource and the `admin` and `viewer` roles to your Permit environment. It creates what is missing and updates what is there, so it is safe to run again.

| Route                  | Token    | What it does                                                                                                                                                                                                 |
| ---------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/config`      | none     | The user pool's domain and the app client ID, for the page's sign-in link.                                                                                                                                   |
| `POST /api/sync`       | ID token | Creates or updates the user in Permit, with the Cognito `sub` as its key and its email. A user with no role in the `default` tenant gets `viewer`; a role given in Permit is kept. Answers the user's roles. |
| `GET /api/permissions` | access   | Which of `say` and `wave` Permit allows the user, in one bulk check.                                                                                                                                         |
| `POST /api/hello/say`  | access   | 200 when Permit allows `say` on `hello`, 403 when it does not.                                                                                                                                               |
| `POST /api/hello/wave` | access   | The same for `wave`.                                                                                                                                                                                         |

The page sends the token as `Authorization: Bearer <token>`. A missing, expired or forged token, or one from another user pool or app client, gets a 401. The sync takes the ID token because only it carries the user's email; the API calls take the access token, the token Cognito issues for calling APIs.

## Requirements

- Docker with Compose.
- A Permit.io environment made for this example, and its environment API key (see [Get your API key](https://docs.permit.io/overview/get-api-key)). Setup writes the policy into it.
- An AWS account with a Cognito user pool and an app client, set up as below.
- For dev mode: Node 24 (see `.nvmrc`) and pnpm through Corepack.

## Create the Cognito user pool

In the [Cognito console](https://console.aws.amazon.com/cognito/home), choose **Create user pool**:

1. Application type: **Single-page application (SPA)**. Name the application. The console creates a public app client: one without a client secret, which the browser needs for the token exchange.
2. Sign-in identifiers: **Email**. Required attributes for sign-up: **email**.
3. Return URL: `http://localhost:3000`.
4. Create the pool. On the app client's **Login pages** tab, check that:
   - the allowed callback URL is `http://localhost:3000` and the allowed sign-out URL is `http://localhost:3000` (add it; the **Sign out** button returns there),
   - the OAuth grant type is **Authorization code grant**,
   - the OpenID Connect scopes include **OpenID** and **Email**.

Note three values for `.env`:

| Variable               | Where to find it                                                                                   |
| ---------------------- | -------------------------------------------------------------------------------------------------- |
| `COGNITO_USER_POOL_ID` | The user pool's overview, such as `us-east-1_AbCdEf123`.                                           |
| `COGNITO_CLIENT_ID`    | **App clients**, the client's ID.                                                                  |
| `COGNITO_DOMAIN`       | **Branding > Domain**, with `https://`, such as `https://my-app.auth.us-east-1.amazoncognito.com`. |

If you run the app on another port (`APP_PORT`), use `http://localhost:<APP_PORT>` as the callback and sign-out URL.

## Run it with Docker Compose

1. Copy the settings: `cp .env.example .env`, then set `PERMIT_API_KEY` and the three `COGNITO_` values.
2. Build and start the PDP, the setup and the app: `docker compose up --build`
3. Open http://localhost:3000.

The app starts once setup has finished. `APP_PORT` and `PDP_PORT` in `.env` change the host ports (default 3000 and 7766). For a Permit backend running on your machine, set `PERMIT_API_URL=http://host.docker.internal:8000`.

## Try it

1. Open http://localhost:3000 and click **Sign in with Cognito**. Sign up on the user pool's login page (Cognito emails you a code to confirm the address), or sign in. Cognito sends you back to the app, which syncs you to Permit: the browser console logs `User synced`.
2. The page shows your email, your Permit user key (your Cognito `sub`) and your role, `viewer`. In Permit's dashboard, **Directory** lists the same user.
3. **What Permit allows you** shows `say: denied` and `wave: allowed`. Click **Say hello**: the app answers `403 Not permitted to say hello`. Click **Wave hello**: `200 Permitted to wave hello`.
4. In Permit's **Directory**, give the user the `admin` role in the `default` tenant. Wait a few seconds for the PDP to get the change, then click **Refresh permissions**: both actions are allowed, and **Say hello** answers 200.

Both buttons always call the API, whatever the page shows, so you can see the backend deny an action on its own.

From a terminal, with a token from the browser's session storage (`session.accessToken`):

```
curl -X POST -H "Authorization: Bearer $ACCESS_TOKEN" http://localhost:3000/api/hello/say
```

## Run it in dev mode

1. Install: `corepack enable && pnpm install --frozen-lockfile`
2. Copy the settings: `cp .env.example .env`, then fill them in.
3. Start the PDP and write the policy: `docker compose up -d pdp setup`
4. Start the app with reload on change: `pnpm dev`, then open http://localhost:3000.

`pnpm dev` reads `.env` and finds the PDP at `PERMIT_PDP_URL` (default http://localhost:7766). `pnpm setup-policy` runs the setup from your machine instead of from Compose.

## Where the application asks Permit

Every line that calls Permit carries a `// Permit check:`, `// Permit read:` or `// Permit write:` comment:

```
git grep -n "// Permit \(check\|read\|write\):" src
```

- `src/permit.ts`: `permit.check()` for each action, `permit.bulkCheck()` for the page's permission list, and the user sync (`api.users.sync`, then `api.users.getAssignedRoles` and, for a user with no role, `api.users.assignRole`).
- `src/write-policy.ts`: the setup's resource and roles.

The token checks are in `src/auth.ts`, the sign-in flow in `public/pkce.js` and `public/app.js`.

## Screenshots

The page before sign-in:

![The signed-out page with the Sign in with Cognito button](screenshots/signed-out.png)

A `viewer` after sign-in: Permit allows `wave` and denies `say`.

![A viewer's page: say denied, wave allowed](screenshots/viewer-signed-in.png)

The same `viewer` after clicking both buttons: the app answers 403 to **Say hello** and 200 to **Wave hello**.

![A viewer's responses: say 403, wave 200](screenshots/viewer-actions.png)

A user given the `admin` role in Permit: both actions are allowed.

![An admin's page: say and wave allowed](screenshots/admin-signed-in.png)

![An admin's responses: say 200, wave 200](screenshots/admin-actions.png)

## Checks

Lint (oxlint, oxfmt, strict TypeScript, including type checks of the browser files from their JSDoc) and test:

```
pnpm lint
pnpm test
```

The tests sign Cognito-shaped tokens with a key of their own and give the app's real verifiers that key, so they check expiry, signatures, issuer and app client without AWS. Permit is replaced at the SDK boundary. `pnpm fix` applies the fixes both tools can make. CI runs these, the visual test below, a dependency audit and the Docker build on every push and pull request that changes this folder (`.github/workflows/cognito-integration.yaml`).

### Tests: the visual smoke test

`e2e/smoke.spec.ts` drives the page in Chromium (Playwright, 1440×900) as each persona in `e2e/fixture.ts`: `admin`, `viewer`, and a `newcomer` with no role, who gets `viewer` at sync. It signs in, checks the email, user key, roles and permission badges, clicks both actions and expects 200 or 403 as the policy says, refreshes, signs out, and fails on any console error or failed request other than the expected 403s.

```
pnpm exec playwright install chromium
pnpm test:e2e
```

It needs no Permit key and no AWS. `e2e/server.ts` runs the app's own `createApp` with a fake Cognito login page and tokens signed by the tests' key, and `e2e/mock-permit.ts` answers the PDP checks and the sync's API calls from the fixture (`test/e2e-fixture.test.ts` checks it against `src/policy.ts`). Neither file is in the Docker image. To run it against a real PDP instead, after setup has written the policy and the `admin` and `viewer` personas have their roles, set `PERMIT_API_KEY`, `PERMIT_API_URL` and `PERMIT_PDP_URL`. On a failure, `test-results/` holds a screenshot and a trace of each failed test; CI uploads them as an artifact.

## License

This folder is licensed under Apache-2.0 (see [LICENSE](LICENSE)); the rest of the repository is MIT.
