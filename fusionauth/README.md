# FusionAuth and Permit

An Express and React app where [FusionAuth](https://fusionauth.io) signs users in and [Permit.io](https://www.permit.io) decides what they may see. When FusionAuth creates a user, a webhook adds the user to Permit with a role chosen from their email address. The page then asks Permit, through a local PDP, before it shows each part of a profile card.

The Permit docs describe it: [FusionAuth and Permit example](https://docs.permit.io/authentication/fusionauth). For the steps to follow in your own app, see [Connect your authentication](https://docs.permit.io/authentication/your-authentication).

[![The profile card for demo.friend@permit.io, who has the friend role: Permit granted view-personal-info and view-gpg-key, so the card shows the profile and a Copy GPG key button, and the decision log lists both GRANTED answers](screenshots/friend-card.png)](screenshots/friend-card.png)

## What's in it

| Path                       | What it does                                                                                                                                                                                                                                                                                                          |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/app.ts`               | The Express server's routes: FusionAuth sign-in and sign-out, the `/sync-user` webhook, and the `/permit` and `/gpg-key` checks.                                                                                                                                                                                      |
| `src/fusionauth.ts`        | The calls to FusionAuth: the OAuth authorization code flow with PKCE (Proof Key for Code Exchange), the user info, and the user search setup uses.                                                                                                                                                                    |
| `src/permit.ts`            | `syncUserToPermit` syncs a FusionAuth user to Permit with the FusionAuth user ID as the user key, and assigns `friend` to `@fusionauth.io` and `@permit.io` addresses and `stranger` to every other address, in the `FusionAuth` tenant. `mayDo` calls `permit.check()`.                                              |
| `src/policy.ts`            | The policy: the tenant, the `card` resource and the roles. `src/setup.ts` writes it to your Permit environment.                                                                                                                                                                                                       |
| `src/config.ts`            | Reads the settings from environment variables. Nothing secret is in the code.                                                                                                                                                                                                                                         |
| `client/`                  | The React app, built with Vite. It signs the user in through the server and asks the server about the two actions on the card.                                                                                                                                                                                        |
| `kickstart/kickstart.json` | FusionAuth's [Kickstart](https://fusionauth.io/docs/get-started/download-and-install/development/kickstart) file. On FusionAuth's first start it creates the API key, the OAuth application (PKCE required, self-service sign-up on), the `user.create` webhook and the two demo users. Its secrets come from `.env`. |
| `docker-compose.yml`       | The PDP (`permitio/pdp-v2`), FusionAuth with its Postgres database, a one-shot `setup` service, and the app.                                                                                                                                                                                                          |
| `e2e/`                     | The browser test and its mock PDP (see [Tests](#tests)).                                                                                                                                                                                                                                                              |

## How the example connects FusionAuth to Permit

1. **Sign-in.** `/login` keeps a PKCE verifier and a `state` value in the session and sends the browser to FusionAuth's login page. FusionAuth sends the browser back to `/oauth-callback`, where the server checks the `state`, exchanges the code with the verifier and the client secret, reads the user's ID and email from FusionAuth's user info endpoint, and keeps them in the session. Each IP address gets 20 requests a minute to these two routes.
2. **User sync.** When FusionAuth creates a user (an admin, the API, or the user on FusionAuth's sign-up page), it calls `/sync-user` with a `user.create` event. The route checks the shared secret in the `Authorization` header, then syncs the user to Permit with the FusionAuth user ID as the key and assigns the role its email gives it. Setup does the same for every user FusionAuth has already, so users created before the webhook existed are in Permit too.
3. **Permission check.** `/permit` takes `?action=&resource=` and calls `permit.check()` with the user ID from the session, the action, and the `card` resource in the `FusionAuth` tenant. It answers `{ "permitted": true }` when Permit allows the action and `{ "permitted": false }` when it denies it. `/gpg-key` answers 403 when Permit denies `view-gpg-key`. The user always comes from the session, never from the request.

## The policy

Setup creates these in your Permit environment:

| Object   | Key          | Details                                           |
| -------- | ------------ | ------------------------------------------------- |
| Tenant   | `FusionAuth` | Every user who signs up or signs in               |
| Resource | `card`       | Actions `view-personal-info` and `view-gpg-key`   |
| Role     | `friend`     | `view-personal-info` and `view-gpg-key` on `card` |
| Role     | `stranger`   | `view-personal-info` on `card`                    |

## The personas

Kickstart creates two users. Both use the password in `DEMO_USER_PASSWORD` (`fusionauth-demo` unless you change it).

| Sign in as                                                          | Role               | On the page                                                        |
| ------------------------------------------------------------------- | ------------------ | ------------------------------------------------------------------ |
| `demo.friend@permit.io`                                             | `friend`           | **Learn more** opens the card, with a **Copy GPG key** button      |
| `demo.stranger@example.com`                                         | `stranger`         | **Learn more** opens the card, without the **Copy GPG key** button |
| A new account from **Create an account** on FusionAuth's login page | Set by its address | As above. The webhook adds it to Permit when FusionAuth creates it |

FusionAuth doesn't verify email addresses in this setup, so anyone who signs up with a `@permit.io` or `@fusionauth.io` address gets `friend`. In your own app, assign roles only from a verified address, or from data the user can't choose.

To see the red `403` notice, remove `view-personal-info` from a role in the Permit Policy Editor and click **Learn more** again. Running setup again puts the permissions back.

## Requirements

- Docker with Compose. For dev mode, also Node 24 (see `.nvmrc`).
- A Permit.io environment made for this example, and its API key. See [Get your API key](https://docs.permit.io/overview/get-api-key).

No FusionAuth account is needed: FusionAuth runs in Compose.

## Run it with Docker Compose

1. Copy `.env.example` to `.env` and set `PERMIT_API_KEY`.
2. Start it: `docker compose up --build`. Compose starts the PDP and FusionAuth (which runs Kickstart on its first start), runs `setup` once (it writes the policy, waits for Kickstart, adds FusionAuth's users to Permit, then exits), and starts the app once setup has finished and the PDP is healthy. FusionAuth's first start takes about a minute.
3. Open http://localhost:3000 and sign in with one of the personas.

`APP_PORT`, `PDP_PORT` and `FUSIONAUTH_PORT` in `.env` change the host ports. To use a Permit backend running on this machine, set `PERMIT_API_URL=http://host.docker.internal:8000`.

Kickstart runs only when FusionAuth's database is empty. After you change `APP_PORT`, the FusionAuth values or `DEMO_USER_PASSWORD`, run `docker compose down -v` to start FusionAuth again from scratch. The users stay in Permit until you delete them there.

The values for FusionAuth in `.env.example` (API key, client secret, webhook secret) are for this local setup only. FusionAuth's port is published on `127.0.0.1`, and its database isn't published.

## Run it in dev mode

The server runs on your machine with Vite's dev server for the React app; the PDP and FusionAuth run in Compose.

1. Install: `corepack enable && pnpm install --frozen-lockfile`
2. Copy `.env.example` to `.env`, set `PERMIT_API_KEY`, and uncomment `FUSIONAUTH_WEBHOOK_URL=http://host.docker.internal:3000/sync-user`, so FusionAuth calls the app on your machine. If FusionAuth has started before, run `docker compose down -v` first.
3. Start the PDP and FusionAuth: `docker compose up -d pdp fusionauth`
4. Write the policy and sync the demo users: `pnpm setup-policy`
5. Start the app: `pnpm dev`, then open http://localhost:3000.

## Try it

1. Open http://localhost:3000 and click **Sign in with FusionAuth**. On FusionAuth's login page, click **Create an account** and sign up with an address you haven't used before.
2. In the Permit dashboard, open **Directory** and select the `FusionAuth` tenant. The user is there with the FusionAuth user ID as its key, and the role its address gives it.
3. Back in the app, click **Learn more** on the card. The card opens when the user's role allows `view-personal-info` on `card`, and the **Copy GPG key** button shows when it also allows `view-gpg-key`. The decision log lists each answer.
4. The app logs each sync and each check (`docker compose logs app`). For a `stranger`:

   ```text
   Synced <user ID> (you@example.com) to Permit with the stranger role.
   you@example.com is PERMITTED to view-personal-info on card
   you@example.com is NOT PERMITTED to view-gpg-key on card
   ```

If the user doesn't appear in step 2, read `docker compose logs app`: a failed sync shows Permit's answer. Running `docker compose run --rm setup` adds every FusionAuth user that is missing.

## Where the application asks Permit

Every line that asks Permit carries a `// Permit check:` comment, and every line that writes to Permit a `// Permit write:` comment:

```
git grep -n "Permit check\|Permit write" src
```

| Route             | What Permit decides or stores                                                                        |
| ----------------- | ---------------------------------------------------------------------------------------------------- |
| `POST /sync-user` | FusionAuth's `user.create` webhook: the user and its role. 401 without the webhook secret.           |
| `GET /permit`     | `?action=&resource=`: the action on `card` in `FusionAuth`, for the session's user. 401 without one. |
| `GET /gpg-key`    | `view-gpg-key` on `card`, before the (made-up) key is sent. 401 without a session.                   |

## Screenshots

Taken against a local Permit backend. Click an image for the full-size file.

| Signed out                                                                                                  | FusionAuth's login page                                                                          |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| [![The signed-out page with the two demo accounts](screenshots/signed-out.png)](screenshots/signed-out.png) | [![FusionAuth's login form](screenshots/fusionauth-login.png)](screenshots/fusionauth-login.png) |

| `friend`: the card with the GPG key                                                                           | `stranger`: the card without it                                                                                                      |
| ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| [![The friend's card with the Copy GPG key button](screenshots/friend-card.png)](screenshots/friend-card.png) | [![The stranger's card, with view-gpg-key denied in the decision log](screenshots/stranger-card.png)](screenshots/stranger-card.png) |

| Sign-up on FusionAuth's page                                                                                | The `403` notice when a role loses `view-personal-info`                                                                |
| ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| [![FusionAuth's registration form](screenshots/fusionauth-sign-up.png)](screenshots/fusionauth-sign-up.png) | [![The 403 notice on the stranger's card](screenshots/stranger-card-denied.png)](screenshots/stranger-card-denied.png) |

## Checks

Lint (oxlint, oxfmt, strict TypeScript) and test:

```
pnpm lint
pnpm test
```

`pnpm fix` applies the fixes both tools can make. The tests call every route with the Permit SDK mocked at its boundary and FusionAuth's endpoints answered by a fake `fetch`, including denies, missing sessions, a forged `state`, a wrong webhook secret and PDP failures. They also cover the user sync, the requests setup sends, the Kickstart file, the configuration and the browser's API client.

## Tests

The browser test (`e2e/card.spec.ts`, Playwright and Chromium) signs in each persona on FusionAuth's own login page and checks the page: the signed-out intro, the `friend`'s card with the **Copy GPG key** button and the key, the `stranger`'s card without them and the `403` from `/gpg-key`, the decision log, and no console errors or failed requests.

It needs no Permit account: `e2e/compose.e2e.yml` swaps the PDP for a mock (`e2e/mock-pdp.ts`) that answers from `e2e/pdp-decisions.json`, the decisions this example's policy gives the two demo users, and swaps `setup` for a wait for Kickstart's users. Nothing in it calls Permit. A unit test checks the fixture against `src/policy.ts` and `kickstart/kickstart.json`. Use the override only for the test.

```
pnpm exec playwright install chromium
export PERMIT_API_KEY=e2e-without-permit  # Compose wants a value; nothing uses it
docker compose -p fusionauth-e2e -f docker-compose.yml -f e2e/compose.e2e.yml up -d --build --wait app
pnpm test:e2e
docker compose -p fusionauth-e2e -f docker-compose.yml -f e2e/compose.e2e.yml down -v
```

To run it against your own Permit environment instead, start the example as in [Run it with Docker Compose](#run-it-with-docker-compose) and run `pnpm test:e2e`. Set `E2E_APP_URL` when the app isn't on http://localhost:3000, and `DEMO_USER_PASSWORD` when you changed it. On a failure, `playwright-report/` and `test-results/` hold the screenshots and traces.

CI runs the checks above, a dependency audit, the Docker build and the browser test on every push and pull request that changes this folder (`.github/workflows/fusionauth.yaml`). Install the repository's prek hooks to run the same checks before each commit (see the [repository README](../README.md)).
