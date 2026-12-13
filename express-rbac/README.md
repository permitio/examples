# Express RBAC and ABAC with Permit.io

A blog API in [Express](https://expressjs.com) whose writes go through an authentication middleware
(JWT) and an authorization middleware that asks [Permit.io](https://www.permit.io) whether the user
may take the request's method on the resource the path names. It is the app of the blog post
[How to Implement Authorization in an Express Application](https://www.permit.io/blog/implement-rbac-authorization-in-express).

[![The demo page: what the API answers each demo user for eleven requests, 200 or 403, and 401 without a token](screenshots/matrix.png)](screenshots/matrix.png)

- **RBAC**: three roles. `admin` may do anything to posts, authors and comments; `writer` updates
  and deletes posts and reads comments; `commenter` reads and creates comments.
- **ABAC**: a writer may create a post only while it is unpublished (`published: false`), unless the
  writer is approved (the user attribute `approved: true`). These are the post's resource set
  `unpublished_posts` and user set `approved_writers`.
- The reads (`GET`) are public. Every other request needs a token, and Permit decides it.

It was moved here from [permitio/permit-express-tutorial](https://github.com/permitio/permit-express-tutorial),
written by [Gabriel Manor](https://github.com/gemanor). This folder is the finished app, the
original's `main` branch, ported to TypeScript, Express 5 and the current Permit SDK. The post's
starting point, the app without the authorization middleware, is commit
[`a2624c6`](https://github.com/permitio/permit-express-tutorial/tree/a2624c6) (the `tutorial`
branch) of the original repository.

## What's in it

- **The app** (`src/`): the post's API on http://localhost:3000, and a demo page (`public/`) that
  sends each request as each demo user and shows the answers.
- **A local PDP** (`permitio/pdp-v2`), connected to your Permit environment, which makes the
  decisions. It has to be a local PDP: Permit's cloud PDP evaluates RBAC only, not ABAC.
- **`setup`**: a one-shot service that writes the roles, the resource and user sets, their grants
  and the four demo users to your Permit environment, then waits until the PDP answers as the policy
  says. It creates what is missing and updates what is there, so it is safe to run again.

| Route                                   | Token | What it does                                                             |
| --------------------------------------- | ----- | ------------------------------------------------------------------------ |
| `GET /post`, `/author`, `/comment`      | none  | `{"hello":"public"}`, also with an ID (`GET /post/1`).                   |
| `POST /post`, `/author`, `/comment`     | yes   | `{"hello":"Authenticated"}` when Permit allows it, 403 when it does not. |
| `PUT` and `DELETE` on `/<resource>/:id` | yes   | The same.                                                                |
| `GET /demo/users`, `POST /demo/token`   | none  | The demo users, and a 15-minute token for one of them.                   |

The handlers are mocks, as in the post: the example is about the middleware. A missing, invalid or
expired token gets a 401.

### The demo users

All four are in the `default` tenant:

| User                              | Role        | Attributes       |
| --------------------------------- | ----------- | ---------------- |
| `admin@permit-blog.app`           | `admin`     |                  |
| `writer@permit-blog.app`          | `writer`    |                  |
| `approved_writer@permit-blog.app` | `writer`    | `approved: true` |
| `commenter@permit-blog.app`       | `commenter` |                  |

`POST /demo/token` signs a token for these four only. It is there so the page and curl can sign in;
Compose publishes the app on 127.0.0.1 only. A real app gets its tokens from its identity provider.

## Requirements

- Docker with Compose.
- A Permit.io environment made for this example, and its environment API key (see
  [Get your API key](https://docs.permit.io/overview/get-api-key)). Setup writes the policy and the
  demo users into it.
- For dev mode: Node 24 (see `.nvmrc`) and pnpm through Corepack.

## Run it with Docker Compose

1. Copy the settings: `cp .env.example .env`, then set `PERMIT_API_KEY` and `ACCESS_TOKEN_SECRET`
   (32 characters or more, such as the output of `openssl rand -hex 32`).
2. Build and start the PDP, the setup and the app: `docker compose up --build`
3. Open http://localhost:3000.

The app starts once setup has finished. `APP_PORT` and `PDP_PORT` in `.env` change the host ports
(default 3000 and 7766). For a Permit backend running on your machine, set
`PERMIT_API_URL=http://host.docker.internal:8000`.

## Try it

The page's table sends eleven requests as each demo user and without a token, and shows each
answer. The form below it sends one request with the user, method, path and body you choose:

- As **Writer**, `POST /post` with `{"published": false}` answers 200; with `{"published": true}` it
  answers 403. As **Approved writer**, both answer 200.
- As **Commenter**, `POST /comment` answers 200 and `DELETE /comment/1` answers 403.

In Permit's **Policy** page, give `writer` the **Create** action on **Post** and save. Wait a few
seconds for the PDP to get the change, then reload the page: the writer may now publish.

From a terminal:

```
TOKEN=$(curl -s -X POST localhost:3000/demo/token -H 'Content-Type: application/json' \
  -d '{"username":"writer@permit-blog.app"}' | jq -r .token)
curl -i -X POST localhost:3000/post -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"published": true}'
```

## Run it in dev mode

1. Install: `corepack enable && pnpm install --frozen-lockfile`
2. Copy the settings: `cp .env.example .env`, then fill them in.
3. Start the PDP and write the policy: `docker compose up -d pdp setup`
4. Start the app with reload on change: `pnpm dev`, then open http://localhost:3000.

`pnpm dev` reads `.env` and finds the PDP at `PERMIT_PDP_URL` (default http://localhost:7766).
`pnpm setup-policy` runs the setup from your machine instead of from Compose.

## How it works

`src/app.ts` puts both middlewares in front of every write, as the post does:

```ts
app.post('/post', authentication, authorization, mockPrivate);
```

- `src/middleware/authentication.ts` reads `Authorization: Bearer <token>`, verifies it with
  `ACCESS_TOKEN_SECRET` (HS256 only) and sets `req.user`.
- `src/middleware/authorization.ts` sends Permit the user, the action and the resource. The action
  is the HTTP method, lowercased; the resource type is the first part of the path, its key the
  second, and its attributes the request body. `PUT /post/1` with `{"published": false}` asks
  whether the user may `put` the `post` with key `1` and `published: false`. If Permit says no,
  the app answers 403; if yes, the request goes on. If the PDP cannot answer, the app answers 502.
- `src/policy.ts` holds the policy as data: the resources and their actions (one per HTTP method),
  the roles, the sets and their grants, and the demo users. `src/write-policy.ts` writes it to
  Permit; `decide()` evaluates it the way the PDP should, for the tests and for setup's check.

The resource attributes come from the request body, as in the post, so the client says whether its
post is published. That is enough to show ABAC. A real API would read the stored post's attributes,
or check the body it is about to save.

Every line that calls Permit carries a `// Permit check:`, `// Permit read:` or `// Permit write:`
comment:

```
git grep -n "// Permit \(check\|read\|write\):" src
```

## Changes from the original

- TypeScript and ESM on Node 24, without a build step; Express 5, which passes a rejected
  middleware promise to the error handler; permitio 2.7.7
  (was 1.1.5). `body-parser`, `dotenv`, `jsdom`, `http-errors` and `nodemon` are gone: Express and
  Node do their jobs, or nothing used them. Jest is replaced with Vitest.
- The environment variables are the SDK's: `PERMIT_API_KEY` (was `PERMIT_SDK_SECRET`) and
  `PERMIT_PDP_URL` (was `PDP_URL`, which pointed at the cloud PDP).
- The authorization middleware split `req.url`, so `GET /post?x=1` asked about the resource
  `post?x=1`. It uses `req.path`. A body that is not a JSON object is no longer sent as attributes.
- An invalid or expired token answered 403, the status for "not allowed". It answers 401, like a
  missing one, and the token must be HS256.
- A PDP that does not answer gives a 502 instead of an unhandled rejection.
- The post's policy was made by hand in Permit's UI. `setup` writes it, with the users the tests
  sign in as.
- The post's ABAC test used an undefined `approved` variable for the approved writer's token. The
  tests here sign in as `approved_writer@permit-blog.app`.
- The license is Apache-2.0, the original's LICENSE file (its `package.json` said ISC).

## Screenshots

As **Writer**, `POST /post` with `{"published": false}`: 200.

![The form as Writer: POST /post with published false answers 200 OK](screenshots/writer-allowed.png)

The same request with `{"published": true}`: 403.

![The form as Writer: POST /post with published true answers 403 Forbidden](screenshots/writer-denied.png)

The policy setup wrote, in Permit's policy editor: `writer` may create only in the
**Unpublished posts** resource set, and the **Approved writers** user set may create any post.

![Permit's policy editor: the writer role's grants, then the Approved writers user set's](screenshots/permit-policy.png)

The two sets, under **ABAC Rules**:

![Permit's ABAC rules: the Approved writers user set and the Unpublished posts resource set](screenshots/permit-abac-rules.png)

The four demo users and their roles, in Permit's **Directory**:

![Permit's directory: admin, writer, approved writer and commenter with their roles](screenshots/permit-directory.png)

## Checks

Lint (oxlint, oxfmt, strict TypeScript, including type checks of the browser files from their
JSDoc) and test:

```
pnpm lint
pnpm test
```

`pnpm test` runs the post's tests (`test/app.test.ts`) and the unit tests against
`e2e/mock-pdp.ts`, a stand-in PDP that answers from `src/policy.ts`. They need no Permit key. `pnpm
fix` applies the fixes both tools can make. CI runs these, the visual test below, a dependency
audit and the Docker build on every push and pull request that changes this folder
(`.github/workflows/express-rbac.yaml`).

### The post's tests against your PDP

After setup has written the policy, with the PDP running and `.env` filled in:

```
pnpm test:pdp
```

It runs `test/app.test.ts` against the PDP at `PERMIT_PDP_URL`, as the post does.

### The visual smoke test

`e2e/smoke.spec.ts` drives the demo page in Chromium (Playwright, 1440×900): it checks every cell of
the table, a writer's denied and allowed `POST /post`, and a 401 without a token, and fails on any
console error other than the expected 401s and 403s.

```
pnpm exec playwright install chromium
pnpm test:e2e
```

It starts the app against the mock PDP. To run it against an app you started, set `E2E_BASE_URL`
(such as `http://localhost:3000`). On a failure, `test-results/` holds a screenshot and a trace of
each failed test; CI uploads them as an artifact.

## License

This folder is licensed under Apache-2.0 (see [LICENSE](LICENSE)); the rest of the repository is
MIT.
