# .NET quickstart: a blog API

An ASP.NET Core API whose blog routes ask Permit before they act, with version 2 of the [Permit.io .NET SDK](https://github.com/permitio/permit-dotnet). It shows:

- an RBAC (role-based access control) policy: what owners, editors and viewers may do with blogs;
- an ABAC (attribute-based access control) rule: an editor may delete the blogs they wrote. The app sends the blog's `author` with the check;
- user sync and role assignment through the SDK;
- what the app answers when a check fails;
- the policy as code, applied with the Permit Terraform provider.

The [Go quickstart](../go-quickstart) is the same example with the Go SDK.

## What's in it

- **The app** (`Program.cs`): an API at http://localhost:8080. The blogs live in memory, so a restart brings back the two demo blogs.
- **A local PDP** (`permitio/pdp-v2`), connected to your Permit environment, which makes the decisions. The ABAC rule needs a container PDP: the Cloud PDP doesn't evaluate it ([Cloud PDP capabilities](https://docs.permit.io/concepts/pdp/cloud-pdp-capabilities)).
- **`setup`** (`PermitSetup.cs`): the same program, started with the argument `setup`. It applies `terraform/main.tf` to your Permit environment, creates the demo users and assigns their roles, then waits until the PDP answers as the policy says. The app starts after it. It is safe to run again: Terraform keeps its state in the `terraform-state` volume, and the user writes are upserts.

## The demo users

Setup creates one user per role in the `default` tenant. The app has no sign-in: send the user's key in the `X-User` header. That header stands in for your authentication; a real app takes the user's key from its session or token. Because anyone who reaches the app may act as any user, Compose publishes the app and the PDP on `127.0.0.1` only.

| User                 | Role     | May                                                   |
| -------------------- | -------- | ----------------------------------------------------- |
| `owner@example.com`  | `owner`  | read, create and delete any blog                      |
| `editor@example.com` | `editor` | read and create blogs, and delete the ones they wrote |
| `viewer@example.com` | `viewer` | read blogs                                            |

The app starts with two blogs: `1` by `owner@example.com` and `2` by `editor@example.com`. `POST /signup` adds more users: it creates the user in Permit and, when the body names a role, assigns it. Picking your own role is a shortcut for the demo; a real app assigns roles another way.

## How the app asks Permit

`Program.cs` creates one client for the whole application, and each blog route checks its action. Creating a blog checks `write` on the type `blog`, in the tenant `default`:

```csharp
var allowed = await permit.CheckAsync("editor@example.com", "write", new Resource("blog"));
```

Deleting a blog sends the blog's key and its `author` with the check, so the PDP can apply the ABAC rule:

```csharp
var resource = new Resource("blog")
{
    Key = "2",
    Attributes = new Dictionary<string, object?> { ["author"] = "editor@example.com" },
};
var allowed = await permit.CheckAsync("editor@example.com", "delete", resource);
```

The PDP allows the check if any rule does: the role (RBAC) or the attributes (ABAC). `false` always means that the PDP denied the action, and the app answers 403. If the PDP can't be reached, `CheckAsync` throws a `PermitException`. The app then does nothing and answers 503.

## Requirements

- Docker with Compose.
- A Permit.io environment made for this example, and its environment API key (Settings > API Keys). Setup writes the policy into it. If the new environment already has a role `editor` or `viewer`, delete it first: Terraform can't create a role that exists.
- For dev mode: the .NET 10 SDK, or a later SDK with the ASP.NET Core 10 runtime, and Terraform 1.5.7 or later.

## Run it with Docker Compose

1. Copy the settings: `cp .env.example .env`, then set `PERMIT_API_KEY`.
2. Build and start the PDP, the setup and the app: `docker compose up --build`
3. Open http://localhost:8080 for the list of routes, then try them with curl (below).

The app starts once setup has finished. The PDP gets a policy change a few seconds after Permit stores it; if it still answers otherwise after 90 seconds, setup fails and says which answer differs. `APP_PORT` and `PDP_PORT` in `.env` change the host ports (default 8080 and 7766).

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

| Route                | Who may                                                               |
| -------------------- | --------------------------------------------------------------------- |
| `GET /`              | anyone: the list of routes                                            |
| `POST /signup`       | anyone: creates the user in Permit, with the role in the body, if any |
| `GET /blogs`         | every role                                                            |
| `POST /blogs`        | owners and editors; the blog's author is the user                     |
| `DELETE /blogs/{id}` | owners, and editors on the blogs they wrote (ABAC)                    |

Without an `X-User` header the blog routes answer 401. A body that is not valid answers 400, a denied check 403, a missing blog 404 (before the check), a check that fails 503, and a Permit API write that fails 502.

## Run it in dev mode

1. Copy the settings: `cp .env.example .env`, then set `PERMIT_API_KEY`.
2. Start the PDP: `docker compose up -d pdp`
3. Run the setup from your machine: `dotnet run -- setup`. It runs `terraform` from your `PATH` and keeps the state in `terraform/terraform.tfstate`, which git ignores.
4. Start the app: `dotnet run`, then open http://localhost:8080. For another port, add `--urls http://localhost:9000`.

The app and the setup read `.env` from this folder, and a variable set in your shell wins over `.env`. They find the PDP at `PERMIT_PDP_URL` (default http://localhost:7766).

## Checks

```sh
dotnet restore tests --locked-mode
dotnet format BlogApi.csproj --verify-no-changes
dotnet format tests/BlogApi.Tests.csproj --verify-no-changes
dotnet test --project tests
terraform -chdir=terraform fmt -check
```

The tests run the API and the setup with the real SDK against a local server that answers as Permit does with `main.tf`, so they need neither Permit nor Docker. `.github/workflows/dotnet-quickstart.yaml` runs the same checks in CI, validates `main.tf` and builds both images.
