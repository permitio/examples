# Fine-grained authorization tradeoffs

A web app that models one authorization rule four ways with [Permit.io](https://www.permit.io) and runs them side by side against the same data. The rule mixes conditions and relationships:

> A user may read a visit when the visit is not concealed, none of its diagnoses is concealed, and its practitioner is advertised.

The blog post [The Unspoken Tradeoffs of Fine-Grained Authorization](https://www.permit.io/blog/possible-tradoffs-of-fine-grained-authorization) walks through the three usual ways to model it, what each one costs, and a fourth way that avoids those costs. This app runs all four on six visits, shows each one's answers next to the rule's, and counts the writes to Permit and the requests to the PDP each one needs.

[![The app after a run: the rule, the six visits, and a results matrix where all four approaches allow visits 123, 102 and 103 and deny 456, 789 and 101](screenshots/overview.png)](screenshots/overview.png)

## The four approaches

| Approach                                            | What Permit holds                                                                                                                                                                                | How the app checks a visit                                                                           | Where the rule lives                                                                  |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| **Tradeoff 1: dirty enforcement code** (`flat`)     | Three resource sets, one condition per entity: `non_consealed_visit`, `non_consealed_diagnosis`, `advertised_practitioner`                                                                       | One `bulkCheck` per visit: the visit, each diagnosis and the practitioner. The app ANDs the answers. | In the app: `flatCheck` in `src/checks.ts`                                            |
| **Tradeoff 2: complex policy code** (`custom-rego`) | The same three resource sets, plus a custom Rego module that joins them                                                                                                                          | One `check` per visit                                                                                | In custom Rego: `policies/custom.rego`                                                |
| **Tradeoff 3: data manipulation** (`graph`)         | Instances and relationship tuples: the sync links a `bool_mark` node to every visit, diagnosis and practitioner that passes its condition, and role derivations carry the user's role along them | One `getUserPermissions` call for all visits                                                         | In the sync: `graphSync` in `src/sync.ts`, and the derivations in `terraform/main.tf` |
| **The fix: foreign-key conditions** (`foreign-key`) | Plain instances, and one resource set, `allowed_visit`, whose conditions follow the visit's `practitioner_id` and `diagnosis` keys to the synced practitioner and diagnosis instances            | One `check` per visit                                                                                | In one resource set: `allowed_visit` in `terraform/main.tf`                           |

The expected answer, from `data/data.json`, is `[true, false, false, false, true, true]` for visits 123, 456, 789, 101, 102 and 103. All four approaches return it.

[![The results matrix: every approach agrees with the rule, and the metric rows show 10, 10, 45 and 11 writes to Permit and 6, 6, 1 and 6 PDP requests](screenshots/results.png)](screenshots/results.png)

### A limit of the data-manipulation approach

The graph in tradeoff 3 grants `visit#diagnosis_visit_user` on a visit when **any** of its diagnoses holds `diagnosis#diagnosis_user`, because Permit's role derivations are ORs. So a visit with one open and one concealed diagnosis is allowed by this approach, while the rule and the other three deny it. None of the six visits in `data/data.json` has that mix, so the demo does not show it; we checked it against a local PDP with an extra visit (diagnoses `y4500` and `y2777`). The model here is the one the post describes. To make it exact, the sync would have to evaluate "all diagnoses are open" itself and link only the visits that pass, which puts more of the rule into the sync: the tradeoff the post describes.

## What's in it

- **The app** (`src/`): the page at http://localhost:3000, and a JSON API. `POST /api/run/<approach>` runs one approach and returns its decisions and metrics; `GET /api/results` returns the latest results.
- **A local PDP** (`permitio/pdp-v2`), connected to your Permit environment. The app checks through its decision API, and reads and writes its OPA (port 8181) for the custom Rego approach and to know when the PDP is ready.
- **`setup`**: a one-shot service that applies `terraform/main.tf` to your Permit environment with the [Permit Terraform provider](https://registry.terraform.io/providers/permitio/permit-io/latest): resources `visit`, `diagnosis`, `practitioner` and `bool_mark`, the role `user`, the resource-set roles and derivations of tradeoff 3, and the four resource sets with the `user` role's rules on them. The state lives in a Compose volume, so running setup again changes nothing. If the environment already has a `visit` resource but setup has no state for it, setup leaves the policy as it is and says so.

Each run of an approach starts from a clean slate:

1. It deletes the instances and relationship tuples the previous approach wrote (of the four resources above), and the `allowed_visit` rule.
2. It syncs the user `fga_user` with the `user` role.
3. It loads the custom Rego module that approach needs into the PDP's OPA: `policies/custom.rego` for tradeoff 2, `policies/reset.rego` (an empty `allow`) for the others.
4. It writes the approach's data, and for the foreign-key approach adds the `user` role's rule on `allowed_visit`.
5. It waits until the PDP holds the rules, generated Rego and role assignment it needs (`src/pdp-state.ts`), then checks all six visits as `fga_user`.

The app writes facts through the PDP (`proxyFactsViaPdp`), so a write returns once the PDP has it. Policy changes (the `allowed_visit` rule) reach the PDP a few seconds after Permit stores them, which is why the foreign-key approach's "Sync and wait" time is longer.

The custom Rego approach writes `custom/root.rego` to the PDP's OPA directly, as the original demo did. That module lasts until the PDP restarts or reloads its policy from Permit. In a real deployment, custom Rego lives in the environment's [GitOps policy repository](https://docs.permit.io/integrations/gitops/overview).

## Requirements

- Docker with Compose.
- A Permit.io environment made for this example, and its environment API key. Setup writes the policy into it, and every run deletes and rewrites the `visit`, `diagnosis`, `practitioner` and `bool_mark` instances and relationships there.
- For dev mode: Node 24 (see `.nvmrc`) and pnpm through Corepack.

## Run it with Docker Compose

1. Copy the settings: `cp .env.example .env`, then set `PERMIT_API_KEY`.
2. Build and start the PDP, the setup and the app: `docker compose up --build`
3. Open http://localhost:3000 and select **Run all four**, or **Run** on one approach. A full run takes about 20 seconds.

`APP_PORT`, `PDP_PORT` and `OPA_PORT` in `.env` change the host ports (default 3000, 7766 and 8181). For a Permit backend running on your machine, set `PERMIT_API_URL=http://host.docker.internal:8000`.

## Run it in dev mode

1. Install: `corepack enable && pnpm install --frozen-lockfile`
2. Copy the settings: `cp .env.example .env`, then set `PERMIT_API_KEY`.
3. Start the PDP and apply the policy: `docker compose up -d pdp setup`
4. Start the app with reload on change: `pnpm dev`, then open http://localhost:3000.

`pnpm run-all` runs the four approaches from the terminal instead, prints each one's answers and metrics, and exits with status 1 if any approach disagrees with the rule:

```
$ pnpm run-all
The rule:     [true,false,false,false,true,true]
flat          [true,false,false,false,true,true]  matches, 10 writes, 6 PDP requests
custom-rego   [true,false,false,false,true,true]  matches, 10 writes, 6 PDP requests
graph         [true,false,false,false,true,true]  matches, 45 writes, 1 PDP request
foreign-key   [true,false,false,false,true,true]  matches, 11 writes, 6 PDP requests
```

Dev mode finds the PDP at `PERMIT_PDP_URL` and its OPA at `OPA_URL` (defaults http://localhost:7766 and http://localhost:8181).

## Screenshots

Taken with a local Permit backend and PDP at 1440×900 and 2× pixel density. Select one to open it full size.

Tradeoff 1 shows what the PDP answered for each question the app asked, and which one denied the visit: visit 456 is concealed, diagnosis `y2777` of visit 789 is concealed, and practitioner `999999` of visit 101 is not advertised.

![The dirty enforcement code card, with the PDP's answer to each visit, diagnosis and practitioner check](screenshots/flat.png)

Tradeoff 3 lists the derived roles the user holds on each visit; the foreign-key approach needs one check per visit and nothing else.

![The data manipulation and foreign-key cards](screenshots/graph.png)

The policy setup creates, in the Permit console: the `user` role's rules on the resource sets (`allowed_visit` is granted only while the foreign-key approach runs) and the resource-set roles behind tradeoff 3.

![The Permit policy editor with the user role's rules on the four resource sets](screenshots/console-policy.png)

![The Permit roles list with the resource roles and their derivations](screenshots/console-roles.png)

## Checks

Lint (oxlint, oxfmt, strict TypeScript) and test:

```
pnpm lint
pnpm test
```

`pnpm fix` applies the fixes both tools can make. CI runs these, the browser test below, a dependency audit, `opa check` on `policies/`, `terraform fmt` and `validate`, and the Docker build on every push and pull request that changes this folder (`.github/workflows/fga-tradeoffs.yaml`).

## Tests

The browser test (`e2e/`, Playwright with Chromium) runs all four approaches from the page and checks that each one agrees with the rule, the per-question answers of tradeoff 1, the derived roles of tradeoff 3, and the JSON API. It needs no Permit environment: Playwright starts `e2e/mock-permit.ts`, a stand-in for Permit's API, the PDP and its OPA that answers checks from `e2e/pdp-answers.json`, and the app in front of it.

```
pnpm exec playwright install chromium   # once
pnpm test:e2e
```

`e2e/pdp-answers.json` was recorded from a real PDP: start the example, run all four approaches, then `pnpm record-answers` (it reads `/api/results` from `E2E_BASE_URL`, default http://localhost:3000).

To run the same test against a real Permit environment, start the example with `docker compose up --build` and point the test at it: `E2E_BASE_URL=http://localhost:3000 pnpm test:e2e`. On a failure, Playwright saves a screenshot and a trace under `test-results/`; CI uploads them as an artifact.

## Credits

This example was written by [Gabriel Manor](https://github.com/gemanor) in the [permitio/fga-tradeoffs](https://github.com/permitio/fga-tradeoffs) repository, for the blog post above; [Maya Barak](https://github.com/maya-barak) added its license. It moved here as a web app with a Compose setup and tests; the data, the Terraform policy and the Rego modules are the original's. One fix: the original ran the foreign-key check with `custom.rego` still loaded, so the custom module, not the resource set, could allow a visit. Every approach but tradeoff 2 now loads `reset.rego` first.

## License

This folder is licensed under Apache-2.0, like the original repository (see [LICENSE](LICENSE)); the rest of the repository is MIT.
