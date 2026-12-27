# Permit.io examples

Runnable applications that use [Permit.io](https://www.permit.io) for authorization. Each example
lives in its own folder, with a README that explains how to run it and a CI workflow that runs only
when that folder changes.

Packages you install live in [permitio/integrations](https://github.com/permitio/integrations), such
as [permit-fastmcp](https://github.com/permitio/integrations/tree/main/permit-fastmcp), Permit's
middleware for FastMCP servers.

| Example                                                    | What it shows                                                                                             | Stack                                                                |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| [ai-access-request-mcp](ai-access-request-mcp)             | A food-ordering chat agent: through Permit's MCP server, children ask parents for access and approvals    | Python, MCP, FastAPI, Gemini or Ollama, Docker, local PDP            |
| [ai-langchain-masked-rag](ai-langchain-masked-rag)         | Full, masked or name-only access per record from ABAC and ReBAC, and a RAG chat at the same levels        | Python, LangChain, Next.js, Terraform, Ollama, local PDP             |
| [ai-langflow-rag-demo](ai-langflow-rag-demo)               | A Langflow RAG chat where Permit ReBAC decides which diagnoses each user's question can retrieve          | Python, Langflow, Ollama, pgvector, Docker, local PDP                |
| [ai-langflow-tutorial](ai-langflow-tutorial)               | The Langflow docs tutorial's flight booking flows on permit-langflow; ai-langflow-rag-demo is the RAG one | Python, Langflow, permit-langflow, Docker, local PDP                 |
| [ai-mongodb-secure-rag](ai-mongodb-secure-rag)             | A RAG API whose vector search only covers the documents Permit (ReBAC) lets the user read                 | Python, FastAPI, LangChain, MongoDB vector search, Docker, local PDP |
| [ai-prompt-filtering](ai-prompt-filtering)                 | An LLM classifies chat prompts, and an ABAC policy decides which of them each user may ask                | TypeScript, OpenAI, Docker, local PDP                                |
| [ai-pydantic-ai](ai-pydantic-ai)                           | A PydanticAI advisor agent: Permit checks prompts, documents, portfolio actions and answers               | Python, PydanticAI, Claude (optional), Docker, local PDP             |
| [astro-rbac](astro-rbac)                                   | An Astro blog where Permit checks each page (read) and each edit and delete by role (RBAC)                | Astro, React, Docker, local PDP                                      |
| [auth0-user-sync](auth0-user-sync)                         | A script that imports existing Auth0 users and their Auth0 roles into a Permit tenant                     | Python, Auth0 Management API                                         |
| [cognito-integration](cognito-integration)                 | Amazon Cognito sign-in, with Permit roles deciding which actions each signed-in user may take             | TypeScript, Express, aws-jwt-verify, Docker, local PDP               |
| [dotnet-quickstart](dotnet-quickstart)                     | A blog API whose routes ask Permit: RBAC roles, an ABAC author rule, user sync, the policy in Terraform   | C#, ASP.NET Core, Permit .NET SDK, Terraform, Docker, local PDP      |
| [elements-demo](elements-demo)                             | Permit Elements, all five kinds, with cookie, bearer, header and JWT logins                               | Next.js, Elements SDK, JWKS, Docker, local PDP                       |
| [express-rbac](express-rbac)                               | The blog post's Express middleware: RBAC roles and ABAC sets on a blog API                                | TypeScript, Express, jsonwebtoken, Docker, local PDP                 |
| [fastapi-middleware](fastapi-middleware)                   | A to-do API whose endpoints share one dependency that asks Permit: RBAC roles and an ABAC delete rule     | Python, FastAPI, Docker, local PDP                                   |
| [fastify-middleware](fastify-middleware)                   | The blog post's Fastify hook: Permit decides each write by role (RBAC) and a published-post rule (ABAC)   | TypeScript, Fastify, Docker, local PDP                               |
| [fga-tradeoffs](fga-tradeoffs)                             | One rule with conditions and relationships, modelled four ways, with the cost of each side by side        | TypeScript, custom Rego, Terraform, Docker, local PDP                |
| [fine-grained-bot-protection](fine-grained-bot-protection) | Different access for humans, good bots and bad bots, classified by Arcjet                                 | TypeScript, Express, Arcjet, Docker, local PDP                       |
| [fleet-ops-demo](fleet-ops-demo)                           | A multi-tenant fleet app: roles down a 5-level tree, partner grants, attribute rules and tenant isolation | Go, Permit Go SDK, custom Rego, local PDP                            |
| [fusionauth](fusionauth)                                   | FusionAuth sign-in, with a webhook that adds each new user to Permit with a role by email domain          | TypeScript, Express, React, FusionAuth, Docker, local PDP            |
| [galactic-health-corporation](galactic-health-corporation) | A healthcare portal with RBAC pilot groups, ReBAC caregivers and member groups, and ABAC date bounds      | Next.js, MUI, UI Permissions SDK + CASL, Better Auth, local PDP      |
| [generated-policy](generated-policy)                       | Permit's generated Rego for RBAC roles and ABAC sets and rules, exported from a PDP and tested with OPA   | TypeScript, Rego, OPA, Docker, local PDP                             |
| [go-quickstart](go-quickstart)                             | A blog API whose routes ask Permit: RBAC roles, an ABAC author rule, user sync, the policy in Terraform   | Go, Permit Go SDK, Terraform, Docker, local PDP                      |
| [hanko-notes](hanko-notes)                                 | Passkey sign-in with Hanko, then Permit RBAC roles and an ABAC owner rule on every note action            | TypeScript, Next.js, MUI, Hanko, Docker, local PDP                   |
| [hasura-python](hasura-python)                             | Home-brewed sign-up and sign-in through Hasura actions, and a Permit check before data is read            | Python, Flask, Hasura, Postgres, Docker, local PDP                   |
| [java-quickstart](java-quickstart)                         | A blog API whose roles, author attributes and blog-to-comment relations decide who may do what            | Java, Spring Boot, Permit Java SDK, Terraform, Docker, local PDP     |
| [mesa-verde-banking](mesa-verde-banking)                   | A bank whose wire transfers combine RBAC, ABAC, ReBAC, a one-time code and approvals                      | Next.js, Better Auth, Permit Elements, Terraform, Docker, local PDP  |
| [mongodb-multitenant-rbac](mongodb-multitenant-rbac)       | A support desk where each company is a tenant, and a customer reads only the tickets it created           | TypeScript, Express, Mongoose, MongoDB, Docker, local PDP            |
| [multitenant-todos](multitenant-todos)                     | Shared to-do lists where each list is a tenant, and a user's role differs from one list to the next       | TypeScript, Express, React, MUI, Auth0, SQLite, Docker, local PDP    |
| [next-todo-auth0](next-todo-auth0)                         | A to-do list where Auth0 signs users in and Permit checks every task action by role                       | TypeScript, Next.js, MUI, Auth0, Docker, local PDP                   |
| [next-todo-rbac](next-todo-rbac)                           | A to-do list where you pick a user and Permit checks each task action by role, tested with Playwright     | TypeScript, Next.js, MUI, Playwright, Docker, local PDP              |
| [nuxt-food-delivery](nuxt-food-delivery)                   | A multi-city food delivery app that combines RBAC, ABAC and ReBAC on the same actions                     | Nuxt, Vue, PrimeVue, Docker, local PDP                               |
| [nuxt-rbac-multitenancy](nuxt-rbac-multitenancy)           | The blog post's Nuxt middleware: each city is a tenant, and roles per city decide every meal and order    | Nuxt, Vue, PrimeVue, Docker, local PDP                               |
| [opal-cedar-blog-api](opal-cedar-blog-api)                 | A blog API in Node.js and Python whose Cedar policy OPAL syncs from git: change a rule, no restart        | Node.js, Express, Python, Flask, Cedar Agent, OPAL, Docker           |
| [opal-cedar-tinytodo](opal-cedar-tinytodo)                 | Cedar's TinyTodo task-list app, with a Cedar agent that OPAL keeps in sync: policies from git, list data  | Rust, warp, Python, Cedar Agent, OPAL, Docker                        |
| [pdp-deployments](pdp-deployments)                         | Ways to run the PDP: Docker Compose, Kubernetes manifests, Helm, Terraform, Pulumi, AWS ECS, Cloud Run    | Kubernetes, Helm, Terraform, Pulumi (Python), Docker, ECS, Cloud Run |
| [permit-portal-demo](permit-portal-demo)                   | A business portal whose every protected action asks Permit first, with five scenarios                     | TypeScript, Express, React, Docker, local PDP                        |
| [pink-mobile](pink-mobile)                                 | Phone plans where RBAC, ReBAC and ABAC decide what managers, representatives and customers may do         | TypeScript, Next.js, Chakra UI, Docker, local PDP                    |
| [prisma-data-filtering](prisma-data-filtering)             | Prisma queries return only the deals a user may read, and mask prices and discounts it may not (ReBAC)    | TypeScript, Prisma, Express, Postgres, Docker, local PDP             |
| [python-quickstart](python-quickstart)                     | A design-sharing API: roles (RBAC), ownership attributes (ABAC) and comment relations (ReBAC)             | Python, FastAPI, SQLAlchemy, Postgres, Terraform, Docker, local PDP  |
| [react-feature-flags-rebac](react-feature-flags-rebac)     | A document manager whose buttons are feature flags: category roles derive document roles (ReBAC)          | React, Vite, UI Permissions SDK + CASL, Express, Docker, local PDP   |
| [react-rbac](react-rbac)                                   | A React dashboard that shows each card and button only when Permit allows the user                        | React Router, React, Express, Docker, local PDP                      |
| [rebac-rego](rebac-rego)                                   | ReBAC in plain Rego: roles inherited down an organization, team and file graph                            | Rego, OPA 1.x, Docker                                                |
| [serverless-framework-rbac](serverless-framework-rbac)     | A Lambda document API where ABAC attributes and folder relations (ReBAC) decide who may create and read   | JavaScript, Serverless Framework, DynamoDB Local, local PDP          |
| [stytch-integration](stytch-integration)                   | Stytch B2B webhooks sync organizations, members and roles to Permit tenants, users and role assignments   | TypeScript, Express, Stytch (mock included), Docker, local PDP       |
| [supabase-nextjs](supabase-nextjs)                         | Supabase Auth and Edge Functions that ask Permit: a creator role per poll (ReBAC), a vote rule (ABAC)     | Next.js, Tailwind, Supabase CLI, Edge Functions, Docker, local PDP   |
| [supabase-rbac](supabase-rbac)                             | A to-do app with Admin and Employee roles, where Edge Functions ask Permit before every write             | React, Vite, Supabase CLI, Edge Functions, Docker, local PDP         |
| [supertokens](supertokens)                                 | SuperTokens sign-up adds each user to Permit with a role, and Permit decides what the demo page shows     | TypeScript, Next.js, SuperTokens, Docker, local PDP                  |
| [trino-authz](trino-authz)                                 | Trino asks the Permit PDP before every query: allow or deny, row filters and column masks                 | Trino, PostgreSQL, Next.js, local PDP                                |
| [vue-firebase-abac-rebac](vue-firebase-abac-rebac)         | Food delivery with Firebase sign-in: Permit decides by role, cost and rides (ABAC), and vendor (ReBAC)    | Vue, PrimeVue, Express, Firebase, Docker, local PDP                  |
| [vue-food-delivery](vue-food-delivery)                     | A food delivery UI that shows or hides each control from Permit decisions, one bulk check per user        | Vue, PrimeVue, UI Permissions SDK + CASL, Express, Docker, local PDP |
| [vue-rbac](vue-rbac)                                       | A food delivery app with a page per role, where Express asks Permit before every API request (RBAC)       | Vue, PrimeVue, Express, Docker, local PDP                            |

Two of Permit's SDKs run in the browser, and the examples call them by these names:

| SDK                | Package                                                                    | What it does                                                       | Examples                                                                                                                                                                                             |
| ------------------ | -------------------------------------------------------------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Elements SDK       | [`@permitio/permit-js`](https://www.npmjs.com/package/@permitio/permit-js) | Logs users in to Permit Elements and shows an element in your page | [elements-demo](elements-demo), [mesa-verde-banking](mesa-verde-banking)                                                                                                                             |
| UI Permissions SDK | [`permit-fe-sdk`](https://www.npmjs.com/package/permit-fe-sdk)             | Shows or hides parts of your own UI by the user's permissions      | [galactic-health-corporation](galactic-health-corporation), [mesa-verde-banking](mesa-verde-banking), [react-feature-flags-rebac](react-feature-flags-rebac), [vue-food-delivery](vue-food-delivery) |

## Checks

Install [prek](https://github.com/j178/prek) 0.5.5 or later, then from the repository root:

```
prek install
prek run --all-files
```

The root `.pre-commit-config.yaml` scans for secrets (gitleaks), checks spelling (typos, configured
in `.typos.toml`) and lints workflows (actionlint, zizmor) and shell scripts (shellcheck, shfmt).
Each example's own `.pre-commit-config.yaml` adds that example's checks, which prek runs from inside
its folder.

In CI, `.github/workflows/repository.yaml` runs the secret scan, the spelling check and the workflow
checks on every push and pull request, and `.github/workflows/<example>.yaml` runs one example's
checks when its folder or its workflow changes.

## Adding an example

1. Put it in a new top-level folder, with a README that explains how to run it.
2. Add `.github/workflows/<folder>.yaml`, filtered to `<folder>/**` and the workflow file itself,
   with every action pinned to a commit SHA.
3. Add the folder's package ecosystem to `.github/dependabot.yml`.
4. Give the folder a `.pre-commit-config.yaml` for its own linters and formatters.

API keys never go in the repository: examples read them from gitignored env files. gitleaks, with
a rule for Permit API keys (`permit_key_…`) in `.gitleaks.toml`, checks every commit locally and
in CI.

## License

MIT. See [LICENSE](LICENSE).
