# Java quickstart: a blog API with the Permit Java SDK

A Spring Boot blog API whose every action asks Permit first, through the
[Permit Java SDK](https://github.com/permitio/permit-java) (`io.permit:permit-sdk-java` 2.2.5). It
is the full example behind the
[Java quickstart](https://docs.permit.io/sdk/java/quickstart-java) in the Permit docs: the same
SDK calls (create the client, sync a user, assign a role, `permit.check()` with and without
attributes), in an app with users, blogs and comments.

Blogs and comments live in memory. Sign-in is a stand-in: the bearer token is the user key. The
policy is Terraform ([`main.tf`](main.tf)), applied to your Permit environment by Docker Compose.

[![Swagger UI for the Blog API: the blog, comment and user routes, each checked with Permit](screenshots/swagger-ui-routes.png)](screenshots/swagger-ui-routes.png)

## What it shows

| Rule                                                                  | Model | How                                                                                                           |
| --------------------------------------------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------- |
| Viewers read blogs and comment; editors read and create blogs         | RBAC  | Top-level roles `viewer`, `editor` and `admin`                                                                |
| An editor updates and deletes their own blogs only                    | ABAC  | The `own_blog` resource set: `resource.author == user.key`. The app sends `author` with each check            |
| A viewer updates and deletes their own comments only                  | ABAC  | The `own_comment` resource set, the same way                                                                  |
| A blog's author deletes any comment on that blog, but can't change it | ReBAC | The author gets the `author` role on the blog instance; each comment's `parent` is its blog, so the author derives `moderator` on the comment |
| An admin deletes any blog or comment                                  | RBAC  | The `admin` role                                                                                              |

## Run it with Docker Compose

You need Docker and a Permit account. Use a fresh environment: setup applies `main.tf` to it, and the
app deletes the `blog` and `comment` instances it finds there when it starts (it keeps blogs in
memory, so instances from an earlier run would be stale).

1. In Permit, create a project or environment and copy its API key (Settings > API Keys).
2. Copy `.env.example` to `.env` and set `PERMIT_API_KEY`.
3. Start it:

   ```shell
   docker compose up --build
   ```

   Compose starts three services:

   - `pdp`: the Permit PDP container (`permitio/pdp-v2`) on port 7766. ABAC rules need it: the
     Cloud PDP can't evaluate them.
   - `setup`: runs `terraform apply` on `main.tf` (the provider is `permitio/permit-io`), keeps the
     state in a volume, and exits. Running it again (`docker compose run --rm setup`) changes
     nothing.
   - `app`: the API on http://localhost:8080, started once setup succeeded and the PDP is healthy.

4. Open Swagger UI at http://localhost:8080/swagger-ui/index.html, or follow the walkthrough below
   with `curl`. In Swagger UI, "Authorize" takes the user key.

`APP_PORT` and `PDP_PORT` in `.env` change the host ports. For a local Permit backend, set
`PERMIT_API_URL=http://host.docker.internal:8000`. Stop it with `docker compose down -v`.

## Screenshots

Swagger UI lists every route (shown above); "Authorize" takes the user key:

![Authorizing as other-user](screenshots/swagger-ui-authorize.png)

`other-user`, a viewer, reads blogs but may not create one:

![A viewer reads the blogs](screenshots/viewer-reads-blogs.png)
![Permit denies a viewer creating a blog](screenshots/viewer-create-blog-denied.png)

`my-user`, an editor, creates a blog. As that blog's author, they may not change `other-user`'s
comment on it, but may delete it:

![An editor creates a blog](screenshots/editor-creates-blog.png)
![Permit denies the blog's author updating another user's comment](screenshots/author-update-comment-denied.png)
![The blog's author deletes the comment](screenshots/author-deletes-comment.png)

`admin-user` deletes anyone's blog, and a user with no role is denied everything:

![An admin deletes another user's blog](screenshots/admin-deletes-blog.png)
![Permit denies a user with no role](screenshots/no-role-read-denied.png)

## Walkthrough

Every request names its user with `Authorization: Bearer <user key>`. Blog and comment IDs count
from 1 after each start of the app.

### 1. Users and roles

Sign up a user. The app syncs it to Permit with `permit.api.users.sync()`; it shows in Permit under
Directory.

```shell
curl -X POST http://localhost:8080/api/users/signup \
  -H 'Content-Type: application/json' -d '{"key":"my-user"}'
```

The user has no role yet, so Permit denies everything:

```shell
curl -i http://localhost:8080/api/blogs -H 'Authorization: Bearer my-user'
# 403 Forbidden
```

Give the user the `viewer` role (`permit.api.users.assignRole()`, in the `default` tenant). Anyone
can give themselves any role here; it stands in for an admin screen.

```shell
curl -X POST http://localhost:8080/api/users/assign-role -H 'Authorization: Bearer my-user' \
  -H 'Content-Type: application/json' -d '{"role":"viewer"}'
curl http://localhost:8080/api/blogs -H 'Authorization: Bearer my-user'
# []
```

### 2. Blogs (RBAC, then ABAC and ReBAC)

Viewers can't create blogs:

```shell
curl -i -X POST http://localhost:8080/api/blogs -H 'Authorization: Bearer my-user' \
  -H 'Content-Type: application/json' -d '{"content":"This is my blog"}'
# 403 Forbidden
```

Make the user an editor too, then create a blog. The app creates the instance `blog:1` in Permit
and gives its creator the `author` role on it.

```shell
curl -X POST http://localhost:8080/api/users/assign-role -H 'Authorization: Bearer my-user' \
  -H 'Content-Type: application/json' -d '{"role":"editor"}'
curl -X POST http://localhost:8080/api/blogs -H 'Authorization: Bearer my-user' \
  -H 'Content-Type: application/json' -d '{"content":"This is my blog"}'
# 201 Created: {"id":1,"author":"my-user","content":"This is my blog","comments":[]}
curl http://localhost:8080/api/blogs/1 -H 'Authorization: Bearer my-user'
```

### 3. Comments (ABAC and ReBAC)

A second user, a viewer, comments on the blog. The app creates `comment:1` and the relationship
`blog:1` is `parent` of `comment:1`.

```shell
curl -X POST http://localhost:8080/api/users/signup \
  -H 'Content-Type: application/json' -d '{"key":"other-user"}'
curl -X POST http://localhost:8080/api/users/assign-role -H 'Authorization: Bearer other-user' \
  -H 'Content-Type: application/json' -d '{"role":"viewer"}'
curl -X POST http://localhost:8080/api/blogs/1/comments -H 'Authorization: Bearer other-user' \
  -H 'Content-Type: application/json' -d '{"content":"This blog is not good!"}'
```

The comment's author may change it (`own_comment`):

```shell
curl -X PUT http://localhost:8080/api/blogs/1/comments/1 -H 'Authorization: Bearer other-user' \
  -H 'Content-Type: application/json' -d '{"content":"This blog is awful!"}'
```

The blog's author may not change it, but may delete it: `my-user` is a `moderator` of the
comment, derived from being the blog's `author`.

```shell
curl -i -X PUT http://localhost:8080/api/blogs/1/comments/1 -H 'Authorization: Bearer my-user' \
  -H 'Content-Type: application/json' -d '{"content":"This blog is great!"}'
# 403 Forbidden
curl -i -X DELETE http://localhost:8080/api/blogs/1/comments/1 -H 'Authorization: Bearer my-user'
# 204 No Content
```

A viewer may delete their own comment:

```shell
curl -X POST http://localhost:8080/api/blogs/1/comments -H 'Authorization: Bearer other-user' \
  -H 'Content-Type: application/json' -d '{"content":"This blog is great!"}'
curl -i -X DELETE http://localhost:8080/api/blogs/1/comments/2 \
  -H 'Authorization: Bearer other-user'
# 204 No Content
```

### 4. Updating and deleting blogs

An editor updates and deletes their own blog (`own_blog`):

```shell
curl -X PUT http://localhost:8080/api/blogs/1 -H 'Authorization: Bearer my-user' \
  -H 'Content-Type: application/json' -d '{"content":"This is my updated blog"}'
curl -i -X DELETE http://localhost:8080/api/blogs/1 -H 'Authorization: Bearer my-user'
# 204 No Content
curl -X POST http://localhost:8080/api/blogs -H 'Authorization: Bearer my-user' \
  -H 'Content-Type: application/json' -d '{"content":"I dont like the comments of other-user"}'
```

### 5. Admin

An admin deletes anyone's blog:

```shell
curl -X POST http://localhost:8080/api/users/signup \
  -H 'Content-Type: application/json' -d '{"key":"admin-user"}'
curl -X POST http://localhost:8080/api/users/assign-role -H 'Authorization: Bearer admin-user' \
  -H 'Content-Type: application/json' -d '{"role":"admin"}'
curl -i -X DELETE http://localhost:8080/api/blogs/2 -H 'Authorization: Bearer admin-user'
# 204 No Content
```

## Run it in dev mode

You need Java 25. Start the PDP and apply the policy with Compose, then run the app on the host:

```shell
docker compose up -d pdp setup
export PERMIT_API_KEY=<your environment API key>
./gradlew bootRun
```

The app reads `PERMIT_API_KEY`, `PERMIT_API_URL` (default `https://api.permit.io`) and
`PERMIT_PDP_URL` (default `http://localhost:7766`), as set in
[`application.yaml`](src/main/resources/application.yaml). Without Docker, apply `main.tf` with
your own Terraform (`terraform init` and `terraform apply` with `TF_VAR_permit_api_key` set), and
run the PDP as in the quickstart.

## The quickstart's steps in this code

| Quickstart step                                         | Here                                                                                                                                                                |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Add `io.permit:permit-sdk-java` to `build.gradle`       | [`build.gradle`](build.gradle)                                                                                                                                      |
| Create the `Permit` client with `withPdpAddress()`      | [`PermitClientConfig`](src/main/java/com/example/blog/config/PermitClientConfig.java). It also sends the data writes through the PDP, so each check sees them at once |
| Sync a user with `permit.api.users.sync()`              | [`UserService.signup`](src/main/java/com/example/blog/service/UserService.java)                                                                                     |
| Assign a role with `permit.api.users.assignRole()`      | [`UserService.assignRole`](src/main/java/com/example/blog/service/UserService.java)                                                                                 |
| `permit.check(user, action, resource)`                  | [`Authorizer.authorize`](src/main/java/com/example/blog/service/Authorizer.java)                                                                                    |
| An ABAC check: a `Resource` with `withAttributes()`     | [`BlogService.resource`](src/main/java/com/example/blog/service/BlogService.java)                                                                                   |
| ReBAC: resource instances, instance roles, relationships | [`BlogService.addBlog` and `addComment`](src/main/java/com/example/blog/service/BlogService.java)                                                                   |

## Where the app asks Permit

| Route                                      | Check                                         | Permit writes                                             |
| ------------------------------------------ | --------------------------------------------- | --------------------------------------------------------- |
| `POST /api/users/signup`                   | none                                          | sync the user                                             |
| `POST /api/users/assign-role`              | none                                          | assign the role in `default`                              |
| `GET /api/blogs`, `GET /api/blogs/{id}`    | `read` `blog`                                 | none                                                      |
| `POST /api/blogs`                          | `create` `blog`                               | instance `blog:<id>`; role `author` on it for the creator |
| `PUT /api/blogs/{id}`                      | `update` `blog:<id>` with `author`            | none                                                      |
| `DELETE /api/blogs/{id}`                   | `delete` `blog:<id>` with `author`            | delete the blog's and its comments' instances             |
| `POST /api/blogs/{id}/comments`            | `create` `comment`                            | instance `comment:<id>`; `blog:<id>` `parent` of it       |
| `PUT /api/blogs/{id}/comments/{commentId}` | `update` `comment:<commentId>` with `author`  | none                                                      |
| `DELETE /api/blogs/{id}/comments/{commentId}` | `delete` `comment:<commentId>` with `author` | delete the comment's instance                             |

A missing or malformed bearer token is 401, a denied check 403, an unknown ID 404, and a failed
call to the PDP or the Permit API 502: the app never allows an action it couldn't check.

## Files

- [`main.tf`](main.tf): the policy. [`setup/setup.sh`](setup/setup.sh) applies it in the `setup`
  service.
- [`src/main/java/com/example/blog`](src/main/java/com/example/blog): the app.
- [`src/test/java/com/example/blog`](src/test/java/com/example/blog): API tests against a fake
  Permit (`FakePermit`, a local HTTP server standing in for the PDP and the API), so the SDK sends
  real requests and the tests check them.
- [`e2e`](e2e): the end-to-end test (see Tests below).
- `gradle.lockfile`, `buildscript-gradle.lockfile` and `gradle/verification-metadata.xml`: every
  dependency's version and SHA-256.

## Tests

`./gradlew build` runs the API tests. The end-to-end test in [`e2e`](e2e) drives Swagger UI in
Chromium with Playwright, as each persona: anonymous, a user with no role, an editor, a viewer, the
blog's author and an admin. It checks each route's answer (allowed, or 401/403 as the policy says),
and fails on any browser console error or unexpected failed request. CI runs it on every pull
request, without Permit: [`e2e/compose.yml`](e2e/compose.yml) runs the app's image with a mock PDP
([`e2e/mock-pdp`](e2e/mock-pdp)) that decides each check from `policy.json`, a copy of `main.tf`'s
rules. You need Docker and Node 24:

```shell
cd e2e
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
docker compose up --build --wait   # the app on http://localhost:8080, with the mock PDP
pnpm test
docker compose down -v
```

To run it against a real Permit instead, start the example with `docker compose up --build` in this
folder and run `pnpm test` in `e2e` (`APP_PORT` or `BASE_URL` pick the app's address). On failure,
`e2e/test-results` holds a screenshot and trace of each failed test (CI uploads them).

## Checks

```shell
./gradlew build          # google-java-format check, Error Prone compile, tests
./gradlew format         # apply google-java-format
osv-scanner scan source --lockfile gradle.lockfile --lockfile buildscript-gradle.lockfile \
  --lockfile e2e/pnpm-lock.yaml
terraform fmt -check && terraform validate
pnpm --dir e2e lint      # oxlint, oxfmt and tsc on the end-to-end test
```

After changing a dependency in `build.gradle`, update the lockfiles and checksums:

```shell
./gradlew --write-verification-metadata sha256 --write-locks build
```

## License

MIT. See [LICENSE](../LICENSE).
