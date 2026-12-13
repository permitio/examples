# Fastify authorization middleware with Permit.io

A blog API in [Fastify](https://fastify.dev) whose writes go through a mock authentication plugin
and an authorization hook that asks [Permit.io](https://www.permit.io) whether the user may take the
request's method on the resource the route names. It is the app of the blog post
[How to Create an Authorization Middleware for Fastify](https://www.permit.io/blog/how-to-create-an-authorization-middleware-for-fastify).

[![curl calls to the running API: a public read answers 200, a writer creating an author gets 403, a writer's unpublished post 200, a writer's published post 403, an approved writer's published post 200](screenshots/api-allowed-denied.png)](screenshots/api-allowed-denied.png)

- **RBAC**: three roles. `admin` may do anything to posts, authors and comments; `writer` updates
  and deletes posts and reads comments; `commenter` reads and creates comments.
- **ABAC**: a writer may create a post only while it is unpublished (`published: false`), unless the
  writer is approved (the user attribute `approved: true`). These are the post's resource set
  `unpublished_posts` and user set `approved_writers`.
- The reads (`GET`) are public. Every other request needs a user, and Permit decides it.

It was moved here from `permitio/permit-fastify-exmple` (private and archived), written by
[Gabriel Manor](https://github.com/gemanor). This folder is the finished app, the original's `main`
branch, ported to Fastify 5, TypeScript ESM on Node 24 and the current Permit SDK. The post's
starting point, the app without the authorization hook, is the original's `tutorial` branch
(commit `187281e`): the same code without the `withPermitMiddleware` import and its `addHook` line.

## What's in it

- **The app** (`src/`): the post's API on http://localhost:3000.
- **A local PDP** (`permitio/pdp-v2`), connected to your Permit environment, which makes the
  decisions. It has to be a local PDP: Permit's cloud PDP evaluates RBAC only, not ABAC.
- **`setup`**: a one-shot service that writes the roles, the resource and user sets, their grants
  and the four demo users to your Permit environment, then waits until the PDP answers as the policy
  says. It creates what is missing and updates what is there, so it is safe to run again.

| Route                                     | `user` header | What it does                                                       |
| ----------------------------------------- | ------------- | ------------------------------------------------------------------ |
| `GET /post`, `/author`, `/comment`        | none          | `{"hello":"public"}`                                               |
| `POST`, `PUT`, `DELETE` on the same paths | required      | `{"hello":"private"}` when Permit allows it, 403 when it does not. |

The handlers are mocks, as in the post: the example is about the hooks in front of them. A write
without a `user` header gets a 401.

### The demo users

All four are in the `default` tenant:

| User                              | Role        | Attributes       |
| --------------------------------- | ----------- | ---------------- |
| `admin@permit-blog.app`           | `admin`     |                  |
| `writer@permit-blog.app`          | `writer`    |                  |
| `approved_writer@permit-blog.app` | `writer`    | `approved: true` |
| `commenter@permit-blog.app`       | `commenter` |                  |

The `user` header is the post's stand-in for authentication: whoever sends it is that user, so
Compose publishes the app on 127.0.0.1 only. A real app takes the user from a verified token.

## Requirements

- Docker with Compose.
- A Permit.io environment made for this example, and its environment API key (see
  [Get your API key](https://docs.permit.io/overview/get-api-key)). Setup writes the policy and the
  demo users into it.
- For dev mode: Node 24 (see `.nvmrc`) and pnpm through Corepack.

## Run it with Docker Compose

```
git clone https://github.com/permitio/examples.git
cd examples/fastify-middleware
cp .env.example .env    # then set PERMIT_API_KEY
docker compose up --build
```

The app starts on http://localhost:3000 once setup has finished. `APP_PORT` and `PDP_PORT` in
`.env` change the host ports (default 3000 and 7766). For a Permit backend running on your machine,
set `PERMIT_API_URL=http://host.docker.internal:8000`.

## Try it

```
# Denied: a writer may not create an author (403)
curl -i -X POST localhost:3000/author -H 'user: writer@permit-blog.app'
# Allowed: a writer creates an unpublished post (200)
curl -i -H 'user: writer@permit-blog.app' --json '{"published": false}' localhost:3000/post
# Denied: a writer may not publish one (403); approved_writer@permit-blog.app may (200)
curl -i -H 'user: writer@permit-blog.app' --json '{"published": true}' localhost:3000/post
```

In Permit's **Policy** page, give `writer` the **Create** action on **Post** and save. Wait a few
seconds for the PDP to get the change, then send the last request again: the writer may now
publish, and the code did not change.

## Run it in dev mode

1. Install: `corepack enable && pnpm install --frozen-lockfile`
2. Copy the settings: `cp .env.example .env`, then set `PERMIT_API_KEY`.
3. Start the PDP and write the policy: `docker compose up -d pdp setup`
4. Start the app with reload on change: `pnpm dev`

`pnpm dev` reads `.env` and finds the PDP at `PERMIT_PDP_URL` (default http://localhost:7766).
`pnpm setup-policy` runs the setup from your machine instead of from Compose.

## How it works

`src/app.ts` registers the private routes in their own scope, as the post does, with both hooks in
front of them:

```ts
// Mock authentication
fastify.register(authenticate);

// Add authorization middleware
fastify.addHook('preHandler', withPermitMiddleware);
```

- `src/plugins/authentication.ts` reads the `user` header and sets `request.user`; without it the
  request gets 401. It is wrapped in `fastify-plugin` so its hook applies to the private routes.
- `src/plugins/authorize.ts` sends Permit the user, the action and the resource. The action is the
  HTTP method, lowercased; the resource type is the first part of the route's path, and its
  attributes are the request body. `POST /post` with `{"published": false}` asks whether the user
  may `post` a `post` with `published: false`. If Permit says no, the hook answers 403 and the
  handler never runs. If the PDP cannot answer, the app answers 502.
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

The policy setup wrote, in Permit's policy editor: `writer` may create only in the
**Unpublished posts** resource set, and the **Approved writers** user set may create any post.

![Permit's policy editor: the writer role's grants, with Create checked only under Unpublished posts, then the Approved writers user set with Create on Post](screenshots/permit-policy.png)

## Changes from the original

- Fastify 5.12.9 (was 4.15), permitio 2.7.7 (was 1.1.5), TypeScript ESM on Node 24 without a build
  step (was CommonJS compiled by `tsc`). `dotenv` and `tsup` are gone: Node reads `.env` and runs
  the TypeScript sources.
- The authorization hook was an `async` function that also took Fastify's `done` callback, and
  never called it. Fastify refuses such a hook (`FST_ERR_HOOK_INVALID_ASYNC_HANDLER`); the
  original's ES2016 build turned the `async` function into a plain one, which hid that. It is a
  plain `async` hook now, and it returns the reply after a 403, as Fastify requires, so the handler
  does not run.
- It read `request.routerPath`, which Fastify 5 removed. It reads `request.routeOptions.url`.
- The private routes registered the mock handler `authenticate` as a plugin, so nothing
  authenticated, and a request without a `user` header was checked as the user `''`. The
  authentication plugin in `plugins/authentication.ts` was never used. It is registered now, and
  answers 401 without a user.
- The hook sent a body that is not a JSON object as the resource's attributes. It sends none.
- The SDK pointed at the cloud PDP, which does not evaluate the post's ABAC rules. It points at the
  local PDP in `PERMIT_PDP_URL`, and the key is `PERMIT_API_KEY` (was `PERMIT_SDK_TOKEN`).
- A PDP that does not answer gives a 502 instead of a 500 with the SDK's error message.
- The post's policy was made by hand in Permit's UI. `setup` writes it, with the users the post
  tests with.
- The license is Apache-2.0, the original's LICENSE file (its `package.json` said ISC).

## Checks

```
pnpm lint       # oxlint, oxfmt, strict TypeScript
pnpm test       # unit tests and the post's walkthrough, against e2e/mock-pdp.ts
pnpm test:e2e   # starts src/server.ts and sends it real requests
```

`e2e/mock-pdp.ts` is a stand-in PDP that answers from `src/policy.ts`, so neither test needs a
Permit key. To send the end-to-end requests to an app you started, such as the Compose one against
your own PDP, set `E2E_BASE_URL` (such as `http://localhost:3000`). `pnpm fix` applies the fixes
both linters can make. CI runs these, a dependency audit and the Docker build on every push and pull
request that changes this folder (`.github/workflows/fastify-middleware.yaml`).

## License

This folder is licensed under Apache-2.0 (see [LICENSE](LICENSE)); the rest of the repository is
MIT.
