# Polls with Supabase and Permit.io

A Next.js polling app where [Supabase](https://supabase.com) signs users in and stores the polls,
and [Permit.io](https://www.permit.io) decides who may edit, delete and vote on each poll. It is the
app of the Permit blog post
[Supabase Authentication and Authorization in Next.js: Implementation Guide](https://www.permit.io/blog/supabase-authentication-and-authorization-in-nextjs-implementation-guide).

[![The home page signed in as bob: four active polls by alice, bob and carol with their vote counts and time left, edit and delete buttons only on bob's own poll, and one expired poll under Past Polls](screenshots/home.png)](screenshots/home.png)

- Supabase Auth answers who the user is: email and password sign-up, and a JWT on every request.
- Permit answers what the user may do with a poll. Three Supabase Edge Functions call Permit for the
  signed-in user, read from the JWT:
  - `syncUser` adds a new user to Permit with the `authenticated` role.
  - `updateCreatorRole` gives the poll's creator the `creator` role on that poll (ReBAC).
  - `checkPermission` asks the PDP whether the user may `read`, `update`, `delete` or `vote` on a
    poll. The UI shows the edit and delete buttons and enables voting from its answers.
- Postgres row-level security enforces the same rules on the data, so a user who skips the UI and
  calls the Supabase API directly can't change someone else's poll or vote on their own.
- Supabase Realtime updates vote counts and poll lists as they change.

Stack: Next.js 16 (Pages Router), React 19, Tailwind CSS 4, `@supabase/supabase-js` 2,
`permitio` 2.7, local Supabase (Supabase CLI), Edge Functions on Deno, and a local PDP
(`permitio/pdp-v2`) in Docker Compose. Nothing runs in Supabase's cloud.

## The policy

`pnpm run setup` (or the Compose `setup` service) writes this policy to your Permit environment. It
is safe to run again: it updates what exists.

- The `polls` resource has the actions `read`, `create`, `update`, `delete` and `vote`, and a
  `createdBy` attribute: the Supabase user ID of the poll's creator.
- `authenticated` (a tenant role every user gets at sign-up) may `read` and `create` polls.
- `creator` (a role on one poll, assigned when the user creates it) may `read`, `update` and
  `delete` that poll.
- `polls_by_others` (an ABAC resource set) holds the polls whose `createdBy` is not the user in the
  check. `authenticated` may `vote` on those, so nobody can vote on their own poll.

| User               | `read`  | `update` | `delete` | `vote`  |
| ------------------ | ------- | -------- | -------- | ------- |
| The poll's creator | Allowed | Allowed  | Allowed  | Denied  |
| Any other user     | Allowed | Denied   | Denied   | Allowed |

![The supabase-nextjs policy in the Permit console: the Authenticated role may create and read Polls and vote on Polls by others; the polls#creator role is listed below it](screenshots/permit-policy-editor.png)

## Run it with Docker Compose

You need Docker, the [Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started)
(tested with 3.5.0) and a [Permit.io account](https://app.permit.io/).

```sh
cp .env.example .env
```

Set `PERMIT_API_KEY` in `.env`: on Permit's [Projects page](https://app.permit.io/projects), open the
environment's menu and choose **Copy API Key**. Use an environment made for this example.

Start local Supabase with the `.env` values exported, so the Edge Functions get them:

```sh
set -a; . ./.env; set +a
supabase start
```

It starts Postgres, Auth, the API gateway, Realtime and the Edge Functions in Docker, applies
`supabase/migrations/`, and prints the local keys. Copy `ANON_KEY` from `supabase status` into
`NEXT_PUBLIC_SUPABASE_ANON_KEY` in `.env`. It is the local stack's well-known demo key, not a secret
of a cloud project. Then:

```sh
docker compose up --build
```

Compose starts the PDP, runs `setup` (the policy), then starts the app on
[http://localhost:3000](http://localhost:3000). `APP_PORT` and `PDP_PORT` in `.env` change the host
ports; if you change `PDP_PORT`, change `PERMIT_PDP_URL` to match and restart Supabase. Stop it all
with `docker compose down` and `supabase stop`.

## Run it in dev mode

You need Node.js 24 and pnpm (`corepack enable` gives you the version in `package.json`).

```sh
cp .env.example .env    # and fill it in as above
pnpm install
pnpm run setup          # writes the policy
set -a; . ./.env; set +a
supabase start
docker compose up -d pdp
pnpm dev
```

`supabase start` serves the Edge Functions from `supabase/functions/` and reloads them when an
`index.ts` changes. After you edit a file in `supabase/functions/_shared/`, run `supabase stop` and
`supabase start` again: the reload doesn't pick those up.

## Try it

1. Open [http://localhost:3000](http://localhost:3000), click **Log In**, then **Need an account?**,
   and sign up as `alice`. Local Supabase confirms emails right away.
2. Open the menu, choose **Manage Polls**, and create a poll with two or more options and an
   expiration date. The poll's card shows edit and delete buttons: alice has the `creator` role on
   it.
3. Open the poll. The options are disabled and the page says **You cannot vote on your own poll**:
   Permit denies `vote`, because the poll isn't in `polls_by_others` for alice.
4. Log out, sign up as `bob` and open alice's poll. Bob sees no edit or delete buttons, and may
   vote. After the vote, the page shows the results.
5. In the Permit dashboard, open **Directory**: alice and bob are there, keyed by their Supabase
   user IDs, with the `authenticated` role, and alice has `creator` on `polls:<poll id>`.

## Screenshots

Taken against local Supabase, a local Permit environment and PDP, with four users and sample
polls.

Signing up. The app then calls `syncUser`, which adds the user to Permit:

![The sign-up dialog with a username, an email and a password](screenshots/sign-up.png)

Alice's polls. Permit allows `update` and `delete` to their creator:

![Manage Polls signed in as alice: the New Poll button and her two polls, each with edit and delete buttons](screenshots/manage-polls.png)

Alice opens her own poll. Permit denies `vote`:

![Alice's poll with its options disabled and the message: You cannot vote on your own poll](screenshots/vote-denied.png)

Bob opens the same poll. Permit allows `vote`:

![The same poll signed in as bob, with its three options enabled](screenshots/vote-allowed.png)

and after his vote, the results:

![The poll's results after bob's vote: Next.js 2 votes, 67%; Remix 1 vote, 33%; Astro 0 votes; and the line: You voted on this poll](screenshots/voted.png)

## How it works

- `supabase/migrations/20250108000000_polls.sql`: the `polls`, `options` and `votes` tables, their
  row-level security policies, and Realtime on all three. Anyone may read; a user creates polls as
  themselves, only a poll's creator may change, delete or add options to it, and a vote must be the
  voter's own, once per poll, on an open poll they didn't create.
- `supabase/functions/_shared/handlers.ts`: what the three Edge Functions do, as plain functions
  over the caller, the poll's creator and the Permit SDK, so the tests can run them without Deno. A
  function never takes a user ID from the request body: the caller is the user of the JWT, and the
  creator comes from the `polls` table.
- `supabase/functions/_shared/deps.ts`: the Deno side. It reads the JWT's user with
  `supabase.auth.getUser()`, reads the poll's `created_by` as that user, builds the Permit client
  from `PERMIT_API_KEY`, `PERMIT_API_URL` and `PERMIT_PDP_URL`, and answers with CORS headers.
- `supabase/functions/{syncUser,updateCreatorRole,checkPermission}/index.ts`: the entry points.
  The gateway rejects a call without a valid Supabase JWT before it reaches them.
- `lib/permissions.ts` and `lib/use-permission.ts`: call the functions with
  `supabase.functions.invoke()`. `usePermission(action, pollId)` answers `false` when signed out or
  when the check fails, and asks again after a sign-up or a new poll.
- `components/NewPoll.tsx`: inserts the poll and its options, calls `updateCreatorRole`, and waits
  until the PDP has the new role before it shows the poll's buttons.
- `components/PollCard.tsx` and `components/ViewPoll.tsx`: the edit and delete buttons, and the
  vote buttons, follow `usePermission`.
- `scripts/policy.ts` and `scripts/setup.ts`: the policy above, written with `permit.api`.

Deleting a poll doesn't delete its resource instance or role assignment in Permit.

## Checks

```sh
pnpm install --frozen-lockfile
pnpm audit --audit-level=low
pnpm lint      # oxlint, oxfmt, strict tsc
pnpm test      # vitest
```

The tests run the Edge Function handlers, the permission client, the policy script and the poll
helpers with Permit and Supabase replaced by fakes, so they need no Supabase and no Permit account.
`deno check` type-checks the Edge Functions' Deno entry points in CI.

## Tests

`e2e/polls.spec.ts` is a Playwright test in Chromium, and runs in CI on every pull request against
local Supabase (the Supabase CLI) with its real Auth, database, Realtime and Edge Functions. The
Edge Functions' Permit is `e2e/mock-permit.ts`, which serves the Permit API and PDP calls they make
and answers checks from the policy in `scripts/policy.ts`, so it needs no Permit account. The test
signs up a creator and a second user, and checks that the creator can edit and delete but not vote,
that the other user can vote once but not edit or delete, and that no page logs a browser error.

```sh
pnpm exec playwright install --only-shell chromium   # once
PERMIT_API_KEY=e2e-api-key \
PERMIT_API_URL=http://host.docker.internal:7799 \
PERMIT_PDP_URL=http://host.docker.internal:7799 supabase start
eval "$(supabase status -o env | grep -E '^(API_URL|ANON_KEY)=')"
NEXT_PUBLIC_SUPABASE_URL="$API_URL" NEXT_PUBLIC_SUPABASE_ANON_KEY="$ANON_KEY" pnpm build
pnpm test:e2e
```

It starts the built app on port 3100 and the mock Permit on 7799 (`E2E_APP_PORT`,
`E2E_PERMIT_PORT` to change them; the second must match the URLs given to `supabase start`). On a
failure, `test-results/` holds a screenshot and a trace of the failed test.

## Changes from the blog post

The post builds the app step by step; this folder is the finished app, brought up to date and fixed:

- Voting is its own `vote` action, allowed by the `polls_by_others` rule. In the post, voting is
  checked as `create`, which every user has, so creators could vote on their own polls.
- The Edge Functions act for the user of the JWT and read the creator from the database. In the
  post, they take a `userId` from the request body, so anyone could act as anyone.
- `checkPermission` sends the poll's creator as `createdBy`, the user sync runs at sign-up, and the
  poll card calls the Edge Function rather than a `/api/checkPermission` route that doesn't exist.
- The PDP runs locally in Docker Compose rather than on a hosted URL in the code, and Supabase runs
  locally with the Supabase CLI, configured in `supabase/config.jsonc`, with the schema in a
  migration rather than SQL pasted into the dashboard.
- A poll's expiration date ends at the end of that day in the user's time zone, not at midnight UTC.

## Origin and credits

This example comes from
[permitio/supabase-fine-grained-authorization](https://github.com/permitio/supabase-fine-grained-authorization),
written by [Timonwa Akintokun](https://github.com/Timonwa) for Studio1HQ and released under the MIT
license (see [LICENSE](LICENSE)). The post's starting point is commit `0f2b69a` of that repo's
`main` branch; this folder is its `final` branch (commit `dc89f9a`), the finished app. The blog post
is by Gabriel L. Manor.
