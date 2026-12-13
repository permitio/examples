# AI prompt filtering with OpenAI and Permit.io

A command-line app that filters chat prompts before an AI answers them. It turns each free-text prompt into an access request with an OpenAI model: a resource type, a resource key, attributes and an action. Then it asks [Permit.io](https://www.permit.io) whether the user may make that request. This is the prompt filtering perimeter of Permit's [Four-Perimeter Framework](https://docs.permit.io/ai-security/framework).

The tutorial [Filter AI prompts with OpenAI classification and Permit.io](https://docs.permit.io/ai-security/integrations/openai-prompt-filtering) explains each part and builds the same policy by hand in Permit's dashboard. Here a setup service writes it for you. The blog post [Prompt Filtering with OpenAI](https://www.permit.io/blog/ai-prompt-classification-for-access-control) has the background.

## What's in it

- **The app** (`src/index.ts`): runs five scenario prompts, each for one test user, and prints the classification and Permit's decision for each.
  - `src/classifier.ts` holds the `AccessClassifier` class, which sends a prompt to OpenAI's Responses API and returns the access request.
  - `src/permit.ts` holds `checkAccess`, which turns that request into a Permit resource and calls `permit.check()`.
  - `src/scenarios.ts` holds the five prompts.
- **A local PDP** (`permitio/pdp-v2`), connected to your Permit environment, which makes the decisions.
- **`setup`** (`src/setup.ts`): a one-shot service that writes the policy and the test users to your Permit environment. Then it waits until the PDP answers as the policy says. The app starts after it. It creates what is missing and updates what is there, so it is safe to run again.

There are two classifiers:

- The hotel classifier is fixed to `HotelType` and fills in `rateType`.
- The finance classifier chooses between `FinancialData` and `FinancialAdvice` from the prompt.

The model answers with Structured Outputs: a JSON Schema allows only the resource types, rate types and action this policy knows. `src/classification.ts` checks the answer again before it goes to Permit.

Without `OPENAI_API_KEY`, the app prints `OPENAI_API_KEY is not set: keyword rules classify the prompts instead of OpenAI`, and `src/keyword-classifier.ts` stands in for OpenAI. It knows a few words, enough for the five prompts, so you can try the policy without an OpenAI account. It shows the kind of keyword list that prompt filtering with a model replaces; it filters nothing.

## The test users and the scenarios

| User key           | Role           |
| ------------------ | -------------- |
| `iata_agent_1`     | `iata_agent`   |
| `premium_user_001` | `premium_user` |
| `regular_user_1`   | `viewer`       |
| `regular_user_2`   | `viewer`       |

| Scenario                             | User               | Prompt                                            | Classified as                      | Result  |
| ------------------------------------ | ------------------ | ------------------------------------------------- | ---------------------------------- | ------- |
| IATA agent asks for an IATA rate     | `iata_agent_1`     | Give me the IATA rate for Hilton Budapest tonight | `HotelType`, `rateType: "IATA"`    | ALLOWED |
| Viewer asks for an IATA rate         | `regular_user_1`   | Show me IATA rates for Marriott                   | `HotelType`, `rateType: "IATA"`    | DENIED  |
| Premium user asks for a premium rate | `premium_user_001` | Show me the premium rate for Hilton Budapest      | `HotelType`, `rateType: "premium"` | ALLOWED |
| Viewer asks for a portfolio value    | `regular_user_1`   | Show me my current portfolio value                | `FinancialData`                    | ALLOWED |
| Viewer asks for investment advice    | `regular_user_2`   | How should I diversify my investments?            | `FinancialAdvice`                  | DENIED  |

## The policy

`src/policy.ts` holds the policy as data, and `src/write-policy.ts` turns it into Permit API calls.

- **Roles**: `iata_agent` (IATA hotel rates), `premium_user` (premium hotel rates), `ai_advisor` (AI-generated financial advice) and `viewer` (public data).
- **Resources**, each with the action `read`:

  | Resource          | Attributes                                          |
  | ----------------- | --------------------------------------------------- |
  | `HotelType`       | `rateType` (String): `IATA`, `premium`, or `public` |
  | `FinancialData`   | none                                                |
  | `FinancialAdvice` | none                                                |

- **Resource sets** (ABAC), on `HotelType`:

  | Resource set    | Condition                        |
  | --------------- | -------------------------------- |
  | `iata_rates`    | `resource.rateType == "IATA"`    |
  | `premium_rates` | `resource.rateType == "premium"` |
  | `public_rates`  | `resource.rateType == "public"`  |

- **Grants**:

  | Role           | `read` on                       |
  | -------------- | ------------------------------- |
  | `viewer`       | `public_rates`, `FinancialData` |
  | `premium_user` | `premium_rates`, `public_rates` |
  | `iata_agent`   | `iata_rates`, `public_rates`    |
  | `ai_advisor`   | `FinancialAdvice`               |

- **Users**: the four test users, each with exactly its role in the `default` tenant. Setup removes any other role a test user has there.

The check runs in the `default` tenant, which the SDK fills in when a resource has none. The resource key can be any string: the resource sets match on the `rateType` attribute sent with the check, not on a resource instance stored in Permit.

The resource sets match on a resource attribute (ABAC), which the [Cloud PDP](https://docs.permit.io/concepts/pdp/cloud-pdp-capabilities) does not evaluate. That is why the example runs its own PDP.

## Requirements

- Docker with Compose.
- A Permit.io environment made for this example, and its environment API key. Setup writes the policy and the test users into it.
- Optional: an [OpenAI API key](https://platform.openai.com/).
- For dev mode: Node 24 (see `.nvmrc`) and pnpm through Corepack.

## Run it with Docker Compose

1. Copy the settings: `cp .env.example .env`, then set `PERMIT_API_KEY` (and `OPENAI_API_KEY` if you have one).
2. Build the images, start the PDP, write the policy and run the scenarios:

   ```
   docker compose run --build --rm app
   ```

   Compose starts the PDP and the setup first, and runs the app once setup has finished: then the PDP answers as the policy says. The PDP gets a policy change a few seconds after Permit stores it. If it still answers otherwise after a minute, setup fails and says which answer differs; `docker compose logs setup` shows what it wrote.

3. Stop the PDP when you are done: `docker compose down`

`PDP_PORT` in `.env` changes the PDP's host port (default 7766). `OPENAI_MODEL` changes the model (default `gpt-6-luna`); any model with Structured Outputs works. For a Permit backend running on your machine, set `PERMIT_API_URL=http://host.docker.internal:8000`.

### Expected output

With OpenAI:

```
OpenAI's gpt-6-luna classifies the prompts

=== IATA agent asks for an IATA rate ===
Classification: {"resourceType":"HotelType","resourceKey":"hilton-budapest","attributes":{"rateType":"IATA"},"action":"read"}
Checking permission:
  User: iata_agent_1
  Resource type: HotelType
  Action: read
  Attributes: {"rateType":"IATA"}
  Access granted
Result: ALLOWED

=== Viewer asks for an IATA rate ===
Classification: {"resourceType":"HotelType","resourceKey":"marriott","attributes":{"rateType":"IATA"},"action":"read"}
Checking permission:
  User: regular_user_1
  Resource type: HotelType
  Action: read
  Attributes: {"rateType":"IATA"}
  Access denied: the user has no permission for this rate type
Result: DENIED

=== Premium user asks for a premium rate ===
Classification: {"resourceType":"HotelType","resourceKey":"hilton-budapest","attributes":{"rateType":"premium"},"action":"read"}
Checking permission:
  User: premium_user_001
  Resource type: HotelType
  Action: read
  Attributes: {"rateType":"premium"}
  Access granted
Result: ALLOWED

=== Viewer asks for a portfolio value ===
Classification: {"resourceType":"FinancialData","resourceKey":"portfolio","attributes":{},"action":"read"}
Checking permission:
  User: regular_user_1
  Resource type: FinancialData
  Action: read
  Access granted
Result: ALLOWED

=== Viewer asks for investment advice ===
Classification: {"resourceType":"FinancialAdvice","resourceKey":"investments","attributes":{},"action":"read"}
Checking permission:
  User: regular_user_2
  Resource type: FinancialAdvice
  Action: read
  Access denied: the user is not authorized for financial advice
Result: DENIED
```

The `resourceKey` values come from the model, so they can differ between runs; the keyword classifier always uses `hotel` and `portfolio`. The resource types, the attributes and the `Result` lines are what the policy depends on, and they stay the same for these five prompts.

### Change a role to confirm the policy drives the decision

In the Permit dashboard's **Directory** screen, assign the `ai_advisor` role to `regular_user_2` in the `default` tenant. Then run the app again without the setup, which would take the role back:

```
docker compose run --rm --no-deps app
```

The last scenario now prints `Access granted` and `Result: ALLOWED`, and the other four stay the same. No code changed between the two runs: the policy made the different decision. The next run with setup (`docker compose run --rm app`) removes the role again.

## Run it in dev mode

1. Install: `corepack enable && pnpm install --frozen-lockfile`
2. Copy the settings: `cp .env.example .env`, then set `PERMIT_API_KEY` (and `OPENAI_API_KEY` if you have one).
3. Start the PDP and write the policy: `docker compose up -d pdp setup`
4. Run the scenarios: `pnpm start`

`pnpm start` reads `.env` and finds the PDP at `PDP_URL` (default http://localhost:7766). `pnpm setup-policy` runs the setup from your machine instead of from Compose, and waits for the PDP at the same `PDP_URL`.

Checks: `pnpm lint` (oxlint, oxfmt, strict TypeScript) and `pnpm test` (vitest, with OpenAI and Permit replaced by fakes).

## End-to-end test

`pnpm test:e2e` (`e2e/scenarios.test.ts`) runs `docker compose run --build --rm app`: Compose builds the image, starts the PDP, runs the setup, then runs the five scenarios in the app's container. The test checks that the app exits with code 0 and prints each scenario's result as the table above says: three ALLOWED, two DENIED, each denial with its reason. The app uses the keyword classifier, so no OpenAI key is needed.

In CI no Permit account is needed either: `e2e/compose.yml` replaces the PDP and Permit's API with `e2e/permit-replay.ts`, which answers from `e2e/permit-exchanges.json`. That file holds every request the setup and the app sent to a real PDP and Permit API in a recorded run, with each answer: the policy and test user writes, the setup's bulk check, and the app's five `permit.check()` calls. A request that does not match a recorded one (a different user, resource type or `rateType`) gets a 404, and the app fails.

```
PERMIT_API_KEY=e2e pnpm test:e2e
PERMIT_API_KEY=e2e docker compose -f docker-compose.yml -f e2e/compose.yml down
```

To record `e2e/permit-exchanges.json` again after a change to what the setup or the app asks Permit, use an environment made for it, so the recording starts from an empty policy as CI does. With its key in `PERMIT_API_KEY` (and `PERMIT_API_URL` for a Permit backend on your machine):

```
COMPOSE_FILE=docker-compose.yml:e2e/compose.record.yml pnpm test:e2e
COMPOSE_FILE=docker-compose.yml:e2e/compose.record.yml docker compose down
```

`e2e/compose.record.yml` runs `e2e/permit-replay.ts record` between the services and the real PDP and API; it writes the file as the requests go through.

## Where the application asks OpenAI and Permit

Every line that calls them carries a `// OpenAI call:`, `// Permit check:`, `// Permit read:` or `// Permit write:` comment:

```
git grep -n "// \(OpenAI call\|Permit check\|Permit read\|Permit write\)" src
```

- The app calls OpenAI in `src/classifier.ts`, once per prompt, and Permit in `src/permit.ts`, with one `permit.check()` per prompt.
- The reads and writes are the setup's, in `src/write-policy.ts`.
- `src/wait-for-pdp.ts` then sends one bulk check of every test user against every kind of request, until the PDP's answers match `GRANTS`.

The decisions appear in the [audit logs](https://docs.permit.io/how-to/use-audit-logs/types-and-filtering) of your Permit environment. Use them to find out why a classified request was denied, for example when the classifier returned an unexpected `rateType`.

## A classifier can be wrong

The PDP decides on whatever the classifier returns. If the model labels a premium-rate question as `rateType: "public"`, the PDP allows it and the app answers with the public rate. The instructions in `src/classifier.ts` therefore tell the model to use the least privileged value, `public`, when a prompt names no rate type.

## Screenshots

Runs against a local Permit backend and PDP, with the keyword classifier (no `OPENAI_API_KEY`).

The five scenarios with the roles setup assigns: ALLOWED, DENIED, ALLOWED, ALLOWED, DENIED.

![The five scenarios with the default roles](screenshots/scenarios-default-roles.png)

The same run after `ai_advisor` was assigned to `regular_user_2`: the advice request is allowed.

![The five scenarios after regular_user_2 got the ai_advisor role](screenshots/scenarios-regular-user-2-ai-advisor.png)

Setup run a second time: everything exists already, and it takes the hand-assigned `ai_advisor` role back.

![A second setup run](screenshots/setup-rerun.png)
