# Go quickstart: a blog API

A Go HTTP API (`net/http`) whose blog routes ask Permit before they act, with the [Permit.io Go SDK](https://github.com/permitio/permit-golang). It is the full example that the [Go SDK quickstart](https://docs.permit.io/sdk/golang/quickstart-golang) points to, and it covers:

- an RBAC (role-based access control) policy: what owners, editors and viewers may do with blogs;
- an ABAC (attribute-based access control) rule: an editor may delete the blogs it wrote. The app sends the blog's `author` with the check;
- checks in a tenant (`WithTenant("default")`);
- user sync and role assignment through the SDK;
- the policy as code, applied with the Permit Terraform provider.

## What's in it

- **The app** (`cmd/server`, `internal/server`): an API at http://localhost:8080. The blogs live in memory, so a restart brings back the two demo blogs.
- **A local PDP** (`permitio/pdp-v2`), connected to your Permit environment, which makes the decisions. The ABAC rule needs a container PDP: the Cloud PDP doesn't evaluate it ([Cloud PDP capabilities](https://docs.permit.io/concepts/pdp/cloud-pdp-capabilities)).
- **`setup`** (`cmd/setup`, `internal/setup`): a one-shot service that applies `terraform/main.tf` to your Permit environment, creates the demo users and assigns their roles, then waits until the PDP answers the demo checks as the policy says. The app starts after it. It is safe to run again: Terraform keeps its state in the `terraform-state` volume, and the user writes are upserts.

## The demo users

Setup creates one user per role in the `default` tenant. The app has no sign-in: send the user's key in the `X-User` header. That header stands in for your authentication; a real app takes the user's key from its session or token. Because anyone who reaches the app may act as any user, Compose publishes the app and the PDP on `127.0.0.1` only.

| User                 | Role     | May                                               |
| -------------------- | -------- | ------------------------------------------------- |
| `owner@example.com`  | `owner`  | read, create and delete any blog                  |
| `editor@example.com` | `editor` | read and create blogs, and delete the ones it wrote |
| `viewer@example.com` | `viewer` | read blogs                                        |

The app starts with two blogs: `1` by `owner@example.com` and `2` by `editor@example.com`. `POST /signup` adds more users: it creates the user in Permit and, when the body names a role, assigns it. Picking your own role is a shortcut for the demo; a real app assigns roles another way.

## The policy

`terraform/main.tf` holds the whole policy. Setup applies it, or apply it yourself with `terraform apply` (see [Run it in dev mode](#run-it-in-dev-mode)).

- **Resource**: `blog`, with the actions `read`, `write` and `delete` and the attribute `author`.
- **RBAC**, roles in the `default` tenant: `owner` may `read`, `write` and `delete`; `editor` may `read` and `write`; `viewer` may `read`.
- **ABAC**: the user set `editors` holds the users with the `editor` role, and the resource set `own_blogs` holds the blogs whose `author` is the user's key. The rule `editors_delete_own_blogs` lets `editors` `delete` `own_blogs`.

## How the app asks Permit

`internal/permitclient` creates the client as the quickstart does, with the PDP's URL:

```go
permitConfig := config.NewConfigBuilder(settings.APIKey).
	WithApiUrl(settings.APIURL).
	WithPdpUrl(settings.PDPURL).
	Build()
permitClient := permit.NewPermit(permitConfig)
```

`internal/server` checks every blog route. Creating a blog checks `write` on the `blog` type in the `default` tenant:

```go
user := enforcement.UserBuilder("editor@example.com").Build()
resource := enforcement.ResourceBuilder("blog").WithTenant("default").Build()
permitted, err := permitClient.Check(user, "write", resource)
```

Deleting a blog sends the blog's key and its `author` attribute with the check, so the PDP can apply the ABAC rule:

```go
resource := enforcement.ResourceBuilder("blog").
	WithKey("2").
	WithTenant("default").
	WithAttributes(map[string]any{"author": "editor@example.com"}).
	Build()
permitted, err := permitClient.Check(user, "delete", resource)
```

The PDP allows the check if any rule does: the role (RBAC) or the attributes (ABAC). `POST /signup` calls `permitClient.SyncUser` and `permitClient.Api.Users.AssignRole`.

## Requirements

- Docker with Compose.
- A Permit.io environment made for this example, and its environment API key (Settings > API Keys). Setup writes the policy into it.
- For dev mode: Go 1.27 or later, and Terraform 1.5.7 or later.

## Run it with Docker Compose

1. Copy the settings: `cp .env.example .env`, then set `PERMIT_API_KEY`.
2. Build and start the PDP, the setup and the app: `docker compose up --build`
3. Open http://localhost:8080 for the list of routes, then try them with curl (below).

The app starts once setup has finished, which is when the PDP answers as the policy says. The PDP gets a policy change a few seconds after Permit stores it; if it still answers otherwise after 90 seconds, setup fails and says which answer differs. `APP_PORT` and `PDP_PORT` in `.env` change the host ports (default 8080 and 7766). For a Permit backend running on your machine, set `PERMIT_API_URL=http://host.docker.internal:8000`.

To start over: `docker compose down -v` removes the Terraform state. The policy stays in your Permit environment; setup finds it there and skips Terraform the next time.

## Try it

```sh
# RBAC: every role may read
curl -s localhost:8080/blogs -H 'X-User: viewer@example.com'

# RBAC, denied: a viewer may not create a blog (403)
curl -s localhost:8080/blogs -H 'X-User: viewer@example.com' \
  -H 'Content-Type: application/json' -d '{"title": "My new blog"}'

# RBAC, allowed: an editor may (201)
curl -s localhost:8080/blogs -H 'X-User: editor@example.com' \
  -H 'Content-Type: application/json' -d '{"title": "My new blog"}'

# ABAC, denied: blog 1 is the owner's, so the editor may not delete it (403)
curl -s -X DELETE localhost:8080/blogs/1 -H 'X-User: editor@example.com'

# ABAC, allowed: blog 2 is the editor's own (204)
curl -s -X DELETE localhost:8080/blogs/2 -H 'X-User: editor@example.com'

# RBAC: the owner may delete any blog (204)
curl -s -X DELETE localhost:8080/blogs/1 -H 'X-User: owner@example.com'

# Create a user with a role, then use it
curl -s localhost:8080/signup -H 'Content-Type: application/json' \
  -d '{"key": "permit1@example.com", "role": "editor"}'
```

A user who signed up appears in the Permit dashboard under **Directory**. The PDP gets the new user a few seconds later. Every check also appears in the **Audit Log**.

## The API

| Route                | Who may                                                                    |
| -------------------- | -------------------------------------------------------------------------- |
| `GET /`              | anyone: the list of routes                                                 |
| `POST /signup`       | anyone: creates the user in Permit, with the role in the body, if any      |
| `GET /blogs`         | every role                                                                 |
| `POST /blogs`        | owners and editors; the blog's author is the user                          |
| `DELETE /blogs/{id}` | owners, and editors on the blogs they wrote (ABAC)                         |

Without an `X-User` header the blog routes answer 401. A denied check answers 403, a missing blog 404 (before the check), a PDP that doesn't answer 503, and a Permit API write that fails 502.

## Run it in dev mode

1. Copy the settings: `cp .env.example .env`, then set `PERMIT_API_KEY`.
2. Start the PDP: `docker compose up -d pdp`
3. Run the setup from your machine: `go run ./cmd/setup`. It runs `terraform` from your `PATH` and keeps the state in `terraform/terraform.tfstate`, both ignored by git.
4. Start the app: `go run ./cmd/server`, then open http://localhost:8080.

The app and the setup read `.env` from the folder you run them in, and a variable set in your shell wins over `.env`. They find the PDP at `PERMIT_PDP_URL` (default http://localhost:7766).

To apply the policy with Terraform yourself instead:

```sh
export TF_VAR_permit_api_key=<your environment API key>
terraform -chdir=terraform init -backend-config=path=terraform.tfstate
terraform -chdir=terraform apply
```

## Checks

```sh
gofmt -l .
go vet -tags e2e ./...
go run honnef.co/go/tools/cmd/staticcheck@2026.2.2 -checks inherit,-SA1019 -tags e2e ./...
go test -race ./...
go run golang.org/x/vuln/cmd/govulncheck@v1.10.0 ./...
terraform -chdir=terraform fmt -check
```

The tests run the API with a fake of the SDK that answers as `main.tf` does, and with the real SDK against a stub PDP, so they need neither Permit nor Docker. `.github/workflows/go-quickstart.yaml` runs the same checks in CI, validates `main.tf` and builds both images.

`e2e/` walks through every route as every demo user against a running stack, including a sign-up that reaches the PDP. With the stack up (`docker compose up --build`):

```sh
E2E_APP_URL=http://localhost:8080 go test -count=1 -tags e2e ./e2e
```

## Screenshots

The screenshots come from a run against a local Permit stack.

Setup's first run applies `main.tf`; the second changes nothing:

![setup's first and second run](screenshots/setup-first-and-second-run.png)

RBAC: every role may read, owners and editors may create, and the blog routes need a user:

![RBAC checks for reading and creating blogs](screenshots/rbac-read-and-create.png)

ABAC: the editor may delete its own blog and not the owner's; the owner may delete any:

![ABAC and RBAC checks for deleting blogs](screenshots/abac-delete-own-blog.png)

Sign-up checks the role, creates the user in Permit with it, and the new editor may write:

![signing up an editor](screenshots/signup-with-role.png)
