# SuperTokens and Permit

A Next.js app where [SuperTokens](https://supertokens.com) signs users up and in, and [Permit.io](https://www.permit.io) decides what they may see. When someone signs up, the app adds them to Permit with a role chosen from their email address. The demo page then asks a local Permit PDP before it shows each part of a profile card.

[![The SuperTokens x Permit home page: a Start Demo button under a line that explains the Friend and Stranger roles](screenshots/home.png)](screenshots/home.png)

The Permit docs walk through it: [SuperTokens and Permit example](https://docs.permit.io/authentication/supertokens). For the steps to follow in your own app, see [Connect your authentication](https://docs.permit.io/authentication/your-authentication).

## What's in it

| File                        | What it does                                                                                                                                                                                                                                                                                                                                                 |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `config/backendConfig.ts`   | Sets up SuperTokens' email and password sign-up and sessions. After SuperTokens creates a new user, `syncNewUsersToPermit` syncs the user to Permit with the SuperTokens user ID as the user key, and assigns `Friend` to `@permit.io` and `@supertokens.com` addresses and `Stranger` to every other address, in the `SuperTokens` tenant (`lib/users.ts`). |
| `pages/api/auth/permit.ts`  | Verifies the SuperTokens session, then calls `permit.check()` with the session's user ID, the requested action, and the `card` resource in the `SuperTokens` tenant. Answers 200 when Permit allows the action and 403 when it denies it.                                                                                                                    |
| `pages/api/auth/gpg-key.ts` | Returns the card's (made-up) GPG key, only to users Permit allows `view-gpg-key` on `card`.                                                                                                                                                                                                                                                                  |
| `pages/demo.tsx`            | Checks `view-personal-info` and `view-gpg-key` on `card` (`lib/card.ts`), and shows or hides parts of the card from the answers.                                                                                                                                                                                                                             |
| `lib/policy.ts`             | The policy: the tenant, the resource and the roles. `scripts/setup.ts` writes it to your Permit environment, and is safe to re-run.                                                                                                                                                                                                                          |
| `docker-compose.yml`        | The PDP (`permitio/pdp-v2`), a one-shot `setup` service, the SuperTokens core with its Postgres database, and the app.                                                                                                                                                                                                                                       |

## The policy

Setup creates these in your Permit environment:

| Object   | Key           | Details                                           |
| -------- | ------------- | ------------------------------------------------- |
| Tenant   | `SuperTokens` | Every user who signs up through the app           |
| Resource | `card`        | Actions `view-personal-info` and `view-gpg-key`   |
| Role     | `Friend`      | `view-personal-info` and `view-gpg-key` on `card` |
| Role     | `Stranger`    | `view-personal-info` on `card`                    |

Role keys are case-sensitive: the app assigns `Friend` and `Stranger` as written.

## The personas

There are no seeded users: you create them by signing up. SuperTokens doesn't verify the address, so any address works.

| Sign up with                                     | Role       | On the demo page                                                     |
| ------------------------------------------------ | ---------- | -------------------------------------------------------------------- |
| An `@permit.io` or `@supertokens.com` address    | `Friend`   | **Learn more** expands the card, with a **Copy GPG Key** button      |
| Any other address, for example `you@example.com` | `Stranger` | **Learn more** expands the card, without the **Copy GPG Key** button |

To see the red `403: You are Unauthorized to do this!` notice, remove `view-personal-info` from a role in the Permit Policy Editor and click **Learn more** again. Running setup again puts the permissions back.

## Requirements

- Docker with Compose. For dev mode, also Node 24 (see `.nvmrc`).
- A Permit.io environment made for this example, and its API key. See [Get your API key](https://docs.permit.io/overview/get-api-key).

## Run it with Docker Compose

1. Copy `.env.example` to `.env` and set `PERMIT_API_KEY`.
2. Start it: `docker compose up --build`. Compose starts the PDP, runs `setup` once (it creates the policy, then exits), starts the SuperTokens core and its database, and starts the app once setup has finished and the PDP and the core are healthy.
3. Open http://localhost:3000.

`APP_PORT`, `PDP_PORT` and `SUPERTOKENS_PORT` in `.env` change the host ports. To use a Permit backend running on this machine, set `PERMIT_API_URL=http://host.docker.internal:8000`; the PDP and the setup service use it.

SuperTokens keeps its users in the `supertokens-db` volume. `docker compose down -v` deletes them; the users stay in Permit until you delete them there.

## Run it in dev mode

1. Install: `corepack enable && pnpm install --frozen-lockfile`
2. Copy `.env.example` to `.env` and set `PERMIT_API_KEY`.
3. Start the PDP and the SuperTokens core: `docker compose up -d pdp supertokens`
4. Create the policy: `pnpm seed`
5. Start the app: `pnpm dev`, then open http://localhost:3000.

## Try it

1. Open http://localhost:3000 and click **Start Demo**. The app opens http://localhost:3000/auth, SuperTokens' sign-in and sign-up form. Sign up with an address you haven't used before. The app adds the user to Permit during sign-up, not on later sign-ins.
2. In the Permit dashboard, open **Directory** and select the `SuperTokens` tenant. The user is there with the SuperTokens user ID as its key, and the role its address gives it.
3. On http://localhost:3000/demo, click **Learn more** on the profile card. The card expands when the user's role allows `view-personal-info` on `card`, and a **Copy GPG Key** button appears when the role also allows `view-gpg-key`.
4. The app logs each sign-up and each check (`docker compose logs app`, or the `pnpm dev` terminal). For a `Stranger`:

   ```text
   Synced <user ID> (you@example.com) to Permit with the Stranger role.
   <user ID> is PERMITTED to view-personal-info on card.
   <user ID> is NOT PERMITTED to view-gpg-key on card
   ```

If the user doesn't appear in step 2, check that `PERMIT_API_KEY` belongs to the environment you're looking at. If sign-up shows an error that mentions Permit, the app log has Permit's answer; SuperTokens has created the account, so sign up again with another address once it's fixed.

## Where the application asks Permit

Every line that asks Permit carries a `// Permit check:` comment, and every line that writes to Permit a `// Permit write:` comment:

```
git grep -n "Permit check\|Permit write" lib pages
```

| Route                                      | What Permit decides or stores                                     |
| ------------------------------------------ | ----------------------------------------------------------------- |
| `POST /api/auth/signup` (SuperTokens' own) | After SuperTokens creates the user: the user and its role         |
| `POST /api/auth/permit`                    | `{ action, resource }`: the action on `card` in `SuperTokens`     |
| `GET /api/auth/gpg-key`                    | `view-gpg-key` on `card` in `SuperTokens`, before the key is sent |

Both checks answer 401 without a valid SuperTokens session. The SuperTokens frontend then refreshes the session and retries, or sends the user to sign in.

## Screenshots

Taken against a local Permit backend, at 1440×900 (2x pixel density).

SuperTokens' sign-up form at `/auth`:

![Sign-up form](screenshots/sign-up.png)

A `Friend` (an `@permit.io` address) after **Learn more** and **Copy GPG Key**: Permit allows both `view-personal-info` and `view-gpg-key`.

![Friend: the expanded card with the GPG key](screenshots/friend-learn-more.png)

A `Stranger` (an `@example.com` address) after **Learn more**: Permit allows `view-personal-info` and denies `view-gpg-key`, so there is no **Copy GPG Key** button.

![Stranger: the expanded card without the key](screenshots/stranger-learn-more.png)

A `Stranger` after `view-personal-info` was removed from the role in Permit: the card stays closed and the 403 notice shows.

![Stranger: the 403 notice](screenshots/stranger-denied.png)

## Checks

Lint (oxlint, oxfmt, strict TypeScript) and test:

```
pnpm lint
pnpm test
```

`pnpm fix` applies the fixes both tools can make. The tests call both API routes with the Permit SDK and the SuperTokens session lookup mocked, including denies, missing sessions and PDP failures; they also cover the sign-up hook, the requests setup builds, the browser's API client, and what the demo page shows for each answer.

### End-to-end test

`e2e/demo.spec.ts` (Playwright, Chromium) runs the app in Docker Compose and goes through it in a browser: the home page, a signed-out visit to `/demo`, then one sign-up per persona through SuperTokens' own form. A `Friend` must see the expanded card and copy the GPG key; a `Stranger` must see the card without the **Copy GPG Key** button and get a 403 from `/api/auth/gpg-key`; a user whose role was removed must see the 403 notice. A console error or a failed request fails the test, except the 403s the persona expects. On failure, Playwright saves a screenshot and a trace in `test-results/`.

It needs no Permit account: `e2e/compose.e2e.yml` replaces the PDP with `e2e/mock-permit.ts`, a stand-in that answers the Permit API calls of sign-up and the PDP's `/allowed` from `e2e/permit-decisions.json` (a unit test keeps that file equal to the roles in `lib/policy.ts`), and skips `setup`. The SuperTokens core and its database are the real ones from `docker-compose.yml`.

```
pnpm exec playwright install chromium
PERMIT_API_KEY=e2e-no-permit docker compose -f docker-compose.yml -f e2e/compose.e2e.yml up -d --build --wait
E2E_PERMIT_STAND_IN_URL=http://localhost:7766 pnpm test:e2e
docker compose -f docker-compose.yml -f e2e/compose.e2e.yml down -v
```

`E2E_BASE_URL` (default http://localhost:3000) must match `APP_PORT`. The same test also runs against a real Permit environment: start the stack with `docker compose up` as above, then run `pnpm test:e2e` without `E2E_PERMIT_STAND_IN_URL`; it then skips the removed-role case, which needs the stand-in.

CI runs these, the end-to-end test, a dependency audit and the Docker build on every push and pull request that changes this folder (`.github/workflows/supertokens.yaml`). Install the repository's prek hooks to run the same checks before each commit (see the [repository README](../README.md)).
