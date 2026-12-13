# ReBAC with OPA, in plain Rego

```mermaid
flowchart BT
  subgraph Resources
    acme["organization:acme"]
    rnd["team:rnd"] -->|parent| acme
    marketing["team:marketing"] -->|parent| acme
    backend["file:backend-readme.md"] -->|parent| rnd
    frontend["file:frontend-readme.md"] -->|parent| rnd
    gateway["file:gateway-config.yaml"] -->|parent| rnd
    website["file:website.js"] -->|parent| marketing
    blog["file:blog-1.pdf"] -->|parent| marketing
    logo["file:logo.psd"] -->|parent| marketing
  end
  sally((sally)) -.->|viewer| acme
  sally -.->|admin| rnd
  tim((tim)) -.->|viewer| acme
  tim -.->|viewer| marketing
  tim -.->|admin| logo
```

Relationship-based access control (ReBAC) written as an [Open Policy Agent](https://www.openpolicyagent.org/)
policy, with no Permit service involved. Files belong to teams and teams to an organization; a role
a user has on a team or the organization also applies to everything below it. The policy finds
those inherited roles with OPA's built-in `graph.reachable`.

This is the example from the post
[How to Implement Relationship-Based Access Control (ReBAC) Using Open Policy Agent (OPA)](https://www.permit.io/blog/relationship-based-access-control-rebac-with-open-policy-agent-opa).

## What is in the folder

| Path                   | What it is                                                                              |
| ---------------------- | --------------------------------------------------------------------------------------- |
| `policy/rebac.rego`    | The policy, package `app.rebac`. `allow` is the decision                                |
| `data/*.json`          | The organization, teams, files, roles and users, loaded at the root of OPA's `data`     |
| `test/rebac_test.rego` | OPA tests: every decision below, plus unknown users, actions, roles and resources       |
| `docker-compose.yml`   | An OPA server (`openpolicyagent/opa:1.23.2`) with the policy and data, on port 8181     |
| `check.sh`             | Asks that server one question and prints the decision and the assignments that allow it |

## The model

| Resource     | Parent          | Actions    |
| ------------ | --------------- | ---------- |
| Organization | none            | view       |
| Team         | an organization | view, edit |
| File         | a team          | view, edit |

Two roles: `admin` grants `view` and `edit`; `viewer` grants `view`. A role is assigned on one
resource, and holds on that resource and on everything below it:

| User  | Assignments                                                                      | So they may                                    |
| ----- | -------------------------------------------------------------------------------- | ---------------------------------------------- |
| sally | `viewer` on `organization:acme`, `admin` on `team:rnd`                           | view everything, edit `team:rnd` and its files |
| tim   | `viewer` on `organization:acme` and `team:marketing`, `admin` on `file:logo.psd` | view everything, edit `file:logo.psd` only     |

## How the policy decides

1. `files`, `teams` and `organizations` key each instance in `data/` by `<type>:<id>`, the form a
   check names its resource in.
2. `full_graph` maps each of them to a list holding its `parent_id`.
3. `input_user` is the user the check names.
4. `allowing_assignments` keeps that user's assignments whose role grants the action and whose
   resource `graph.reachable(full_graph, {input.resource})` reaches: the resource itself, its team,
   its organization.
5. `allow` is `true` when at least one assignment is left, and `false` otherwise (`default allow`).

A check is a JSON input:

```json
{ "user": "sally", "action": "edit", "resource": "file:gateway-config.yaml" }
```

## Run it

### With the OPA CLI

Install [OPA](https://www.openpolicyagent.org/docs/#running-opa) 1.23.2 or later, then from this
folder:

```sh
echo '{"user": "sally", "action": "edit", "resource": "file:gateway-config.yaml"}' |
  opa eval --data policy/ --data data/ --stdin-input --format pretty 'data.app.rebac.allow'
```

It prints `true`: sally is `admin` on `team:rnd`, the parent of `gateway-config.yaml`. Ask
`data.app.rebac.allowing_assignments` instead to see which assignment allowed it.

### As an OPA server

With Docker, `curl` and `jq`:

```sh
docker compose up -d
./check.sh sally edit file:gateway-config.yaml
./check.sh tim edit file:gateway-config.yaml
./check.sh tim view file:gateway-config.yaml
```

```text
allow: true
  via admin on team:rnd
allow: false
allow: true
  via viewer on organization:acme
```

`check.sh` posts the input to `POST /v1/data/app/rebac` and prints `allow` and the allowing
assignments. Set `OPA_PORT` for both commands if port 8181 is taken. Stop the server with
`docker compose down`.

## Checks

```sh
opa fmt --list --fail policy/ test/
opa check --strict policy/ data/ test/
opa test --coverage --threshold 100 policy/ data/ test/
```

CI (`.github/workflows/rebac-rego.yaml`) runs these with a checksum-verified `opa` 1.23.2, then
starts the Compose server and checks `check.sh`'s answers.

## Changes from the original repository

The example comes from [permitio/rebac-rego-example](https://github.com/permitio/rebac-rego-example),
written by Gabriel Manor ([@gemanor](https://github.com/gemanor)), with its README and the post by
Daniel Bass ([@danielbass37](https://github.com/danielbass37)). The policy is the same; these
changed:

- The Rego uses the v1 syntax (`if`, `contains`) that OPA 1.x requires, instead of
  `import future.keywords`.
- `data/roles.json` had trailing commas, which is not valid JSON, so OPA could not load it.
- tim's file-specific `admin` assignment was on `file:design.psd`, a file that is not in the data;
  it is now on `file:logo.psd`, as the post describes.
- tim also gets `viewer` on `organization:acme`, as the post's diagram and its policy ("every user
  part of the Acme organization should have View access") describe.
- Tests, a Compose server and `check.sh` are new.

## License

MIT, like the rest of this repository. See [LICENSE](../LICENSE).
