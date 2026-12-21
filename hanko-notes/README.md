# Hanko Notes

A Next.js notes app that signs users in with [Hanko](https://www.hanko.io) passkeys and asks
[Permit.io](https://www.permit.io) who may read, create, change and delete notes. It is the code for
the Permit docs tutorial [Hanko and Permit](https://docs.permit.io/authentication/hankopermit).

[![Hanko Notes: Alice's notes, hers marked You](screenshots/alice-notes.png)](screenshots/alice-notes.png)

- **Authentication:** Hanko's `<hanko-auth>` element signs users in with a passkey or an email
  code. The app verifies Hanko's session token (the `hanko` cookie) against Hanko's JSON Web Key
  Set and uses its `sub` claim as the user's key.
- **User sync:** when Hanko's sign-in flow completes, the app adds the user to Permit with the
  `user` role in the `default` tenant. A user Permit already knows keeps their roles.
- **RBAC:** every user may read and create notes; only admins may change and delete any note.
- **ABAC:** the "Owned Notes" resource set (`resource.owner` equals `user.key`) lets users change
  and delete the notes they wrote.

## Users

There are no seeded users: you sign up with Hanko. Two users show the whole policy.

| User                                                           | Role in Permit | May do                                                             |
| -------------------------------------------------------------- | -------------- | ------------------------------------------------------------------ |
| The first user you sign up, made admin in the Permit dashboard | `admin`        | Read, create, change and delete every note                         |
| A second user                                                  | `user`         | Read and create notes; change and delete only the notes they wrote |

To make a user an admin, open **Directory** in the Permit dashboard and assign them the `admin`
role in the `default` tenant. No code changes.

## Run it with Docker Compose

You need Docker, a [Permit.io account](https://app.permit.io/) and a Hanko project (or the local
Hanko below).

1. **Hanko.** In [Hanko Cloud](https://cloud.hanko.io/), create an organization, then a project
   with the App URL `http://localhost:3000`. In the project, open **Settings** > **General** and
   copy the API URL.
2. **Permit.** Copy the API key of the environment you want to use (Permit dashboard: **Settings**
   > **API Keys**). Use an environment made for this example: setup writes its policy there.
3. Copy `.env.example` to `.env` and set `PERMIT_API_KEY` and `HANKO_API_URL`.
4. Start it:

   ```
   docker compose up --build
   ```

   Compose starts a local PDP, runs `setup` once (it writes the policy below to your Permit
   environment and exits; safe to run again), then the app on http://localhost:3000.

5. Open http://localhost:3000, sign up, and create a passkey when Hanko asks for one.

Stop it with `docker compose down` (add `-v` to delete the notes too).

### Without a Hanko Cloud project

The `local-hanko` profile runs Hanko itself (with its database), and Mailpit, which catches the
sign-in emails Hanko sends:

1. In `.env`, set `HANKO_API_URL=http://localhost:8000` and uncomment
   `HANKO_SERVER_API_URL=http://hanko:8000` (the address the app's server reaches Hanko at inside
   Compose).
2. Start it: `docker compose --profile local-hanko up --build`
3. Open http://localhost:3000 and choose **Create account**. Hanko's emails, with the sign-in
   codes, show at http://localhost:8025.

Hanko's configuration is in `hanko/config.yaml`. It is for local use only. It turns off Hanko's
passwords and second factors, so users sign in with an email code or a passkey.

### Ports

`APP_PORT` (3000), `PDP_PORT` (7766), `HANKO_PORT` (8000) and `MAILPIT_PORT` (8025) in `.env`
change the host ports. With another `APP_PORT`, set the Hanko project's App URL to match. The
local Hanko and Mailpit listen on `127.0.0.1` only.

## The Permit policy

`scripts/policy.ts` writes what the docs tutorial builds in the dashboard:

| Object              | Key           | Details                                                                               |
| ------------------- | ------------- | ------------------------------------------------------------------------------------- |
| Resource            | `notes`       | Actions `get`, `post`, `put`, `delete` (the HTTP methods); attribute `owner` (string) |
| Role                | `admin`       | `get`, `post`, `put`, `delete` on `notes`                                             |
| Role                | `user`        | `get`, `post` on `notes`                                                              |
| Resource set (ABAC) | `owned_notes` | Notes where `resource.owner` equals `user.key`                                        |
| Resource set rule   | `user`        | `put`, `delete` on `owned_notes`                                                      |

To build it by hand instead, as the tutorial does, don't run `setup`: start only the PDP
(`docker compose up pdp`) and run the app in dev mode (below). Then follow the tutorial's steps in
the dashboard: the RBAC policy first, then ABAC.

## Where the app asks Permit

| Where                             | What                                                                                        |
| --------------------------------- | ------------------------------------------------------------------------------------------- |
| `src/proxy.ts`                    | Authenticates page requests: no valid Hanko session, no pages but the login page            |
| `src/lib/api.ts` (`requireUser`)  | Verifies the Hanko session of each API request (401 without one)                            |
| `src/lib/api.ts` (`authorize`)    | `permit.check(user, action, { type: 'notes', key, attributes: { owner } })` (403 on deny)   |
| `src/app/api/notes/route.ts`      | `GET` checks `get`; `POST` checks `post` and stores the note with the session user as owner |
| `src/app/api/notes/[id]/route.ts` | `PUT` and `DELETE` check `put` / `delete` with the stored note's owner                      |
| `src/app/api/permit/route.ts`     | Syncs the signed-in user: `users.sync` and `roleAssignments.assign` for new users           |
| `src/components/HankoAuth.tsx`    | Calls `/api/permit` when Hanko's sign-in flow completes                                     |

The action is the HTTP method in lowercase. For a change or a delete, the PDP gets the owner of
the note as stored on the server, never an owner sent in the request, so a user can't pass
someone else's note off as their own.

## Check the policy

1. Sign up (**Create account**) as the first user and create two notes.
2. Delete one of them: allowed, because you wrote it (Owned Notes).
3. Log out (the account menu, top right), sign up as a second user, and create a note.
4. As the second user, delete the first user's note: Permit denies it, and the app shows `You are
   not allowed to access this resource.` The Permit **Audit Log** shows the denied `delete`.
5. In the Permit dashboard, make the first user an admin. Sign in as them and delete the second
   user's note: allowed.

## Dev mode

With Node 24 and pnpm (the version in `package.json`'s `packageManager`; `corepack enable` picks it
up):

```
pnpm install
docker compose up pdp        # the PDP the app asks, on http://localhost:7766
pnpm run setup               # writes the policy (skip it to build the policy by hand)
pnpm dev                     # http://localhost:3000
```

`pnpm dev` reads `.env`. The notes are stored in `.data/notes.db` (SQLite, Node's `node:sqlite`).

## Checks

```
pnpm lint    # oxlint, oxfmt, tsc
pnpm test    # vitest: the API routes, the proxy, token verification, the store, the policy, the note card
pnpm audit --audit-level=low
```

The tests run without Hanko or Permit: Permit is replaced at the SDK boundary
(`test/permit-fake.ts`), and Hanko by a local server that serves a key set and signs tokens like
Hanko's (`test/hanko-fake.ts`).

## Tests

`e2e/notes.spec.ts` is a Playwright smoke test of the running app, and runs in CI on every pull
request. Alice (admin) and Bob (user) sign up through the local Hanko, with the email codes read
from Mailpit. The test checks the login page, the notes board and the account menu, and that Bob
may change and delete only his own notes while Alice may change and delete his. It fails on any
console error, failed request or HTTP error but the 403s it expects.

It needs no Permit account: `e2e/compose.e2e.yml` replaces the PDP with a mock
(`e2e/pdp-mock/`) that answers from the decisions in `e2e/pdp-mock/fixture.json`, and skips
`setup`. `pnpm test` checks that the fixture matches `scripts/policy.ts`.

```
export PERMIT_API_KEY=e2e-mock-not-a-key HANKO_API_URL=http://localhost:8000
docker compose -p hanko-notes-e2e -f docker-compose.yml -f e2e/compose.e2e.yml \
  --profile local-hanko up --detach --build --wait
pnpm exec playwright install chromium   # once
pnpm test:e2e
docker compose -p hanko-notes-e2e -f docker-compose.yml -f e2e/compose.e2e.yml \
  --profile local-hanko down --volumes
```

The test signs the personas up, so it needs a fresh stack: run `down --volumes` before running
it again. With other host ports in `.env`, set `APP_PORT` and `MAILPIT_PORT` for `pnpm test:e2e`
too. On a failure, `test-results/` holds a screenshot and a trace of the failed test.

## Screenshots

Taken with a local Permit backend and PDP and the `local-hanko` profile. Alice signed up first and
was then made an admin; Bob is a user.

Hanko's sign-in element, with email codes and passkeys:

![The login page: Hanko's sign-in element with an email field and a passkey button](screenshots/login.png)

Alice, a user, sees every note: hers are marked **You**, Bob's carry his email:

![Alice's notes, hers marked You and Bob's marked with his email](screenshots/alice-notes.png)

The account menu: Hanko's profile element (emails, passkeys, sessions) and the logout button:

![The account menu](screenshots/profile.png)

Bob may not delete Alice's Groceries note: Permit denies it and the app shows why:

![Bob's delete of Alice's note denied: You are not allowed to access this resource](screenshots/user-delete-denied.png)

Nor change her Release plan note:

![Bob's change to Alice's note denied, with the error in the edit form](screenshots/user-edit-denied.png)

Alice as an admin may change and delete every note, Bob's too: she edited his Standup notes and
deleted his todo:

![Alice as an admin, after editing Bob's Standup notes and deleting his todo](screenshots/admin-notes.png)

## License

Apache 2.0. See [LICENSE](LICENSE).
