# Secure a PydanticAI agent with Permit.io

A financial advisor agent built with [PydanticAI](https://ai.pydantic.dev) whose every step asks
[Permit.io](https://www.permit.io) first. It applies all four perimeters of Permit's
[Four-Perimeter Framework](https://docs.permit.io/ai-security/framework):

| Perimeter              | Where in the code                                      | Permit call                                                                      |
| ---------------------- | ------------------------------------------------------ | -------------------------------------------------------------------------------- |
| Prompt filtering       | `filter_prompt`, before the model sees the question    | `permit.check()` for `receive` on `financial_advice`, with `is_ai_generated`     |
| RAG data protection    | the `access_financial_knowledge` tool                  | `permit.filter_objects()` for `read` on each `financial_document`                |
| Secure external access | the `manage_portfolio` tool                            | `permit.check()` for `read`, `analyze` or `update` on the `portfolio`            |
| Response enforcement   | `validate_financial_response`, the output validator    | `permit.check()` for `requires_disclaimer` on `financial_response`, with `contains_advice` |

The model never decides whether a check runs. Prompt filtering and response enforcement run in
code around the model, and the two tools are the only way the model reaches the documents and the
portfolio. A check the PDP cannot answer raises `SecurityError`, and the agent stops.

The tutorial [Secure a PydanticAI agent with Permit.io](https://docs.permit.io/ai-security/integrations/pydantic-ai)
explains each perimeter. Here a setup service writes the policy for you.

## What's in it

- `example/agent.py`: the agent, its two tools, the output validator, `filter_prompt` and `ask`,
  which runs a question through all four perimeters. The two keyword classifiers
  (`classify_prompt_for_advice`, `classify_response_for_advice`) stand in for a real classifier.
- `example/main.py`: asks the demo questions as every demo user and prints each answer.
- `example/policy.py`: the policy and the demo users, as data.
- `example/config.py`: writes them to your Permit environment, then waits until the PDP answers
  as the policy says. It creates what is missing and updates what is there, so it is safe to run
  again. When the Permit API answers with a server error, it writes everything again, up to 3
  times.
- `example/scripted_model.py`: without `ANTHROPIC_API_KEY`, a scripted stand-in calls the tools and
  answers instead of Claude. The tools, the output validator and every Permit check run the same
  way, so you can try the policy without an Anthropic account. It understands the demo questions
  and little else.
- A local PDP (`permitio/pdp-v2`), connected to your Permit environment, which makes the decisions.

## The policy

`example/policy.py` holds it; this is what `example/config.py` writes.

**Resources**

| Resource             | Actions                     | Attributes                                                  |
| -------------------- | --------------------------- | ----------------------------------------------------------- |
| `financial_advice`   | `receive`                   | `is_ai_generated` (bool): the question asks for advice      |
| `financial_document` | `read`                      | `doc_type`, `classification` (`public`, `restricted`, `confidential`) |
| `portfolio`          | `read`, `analyze`, `update` | none                                                        |
| `financial_response` | `requires_disclaimer`       | `contains_advice` (bool)                                    |

**User attributes**: `clearance_level` (`low` or `high`) and `ai_advice_opted_in` (bool).

**Roles** grant only the portfolio actions: `premium_user` may `read`, `analyze` and `update` it,
`restricted_user` may only `read` it.

**Condition sets and rules** (ABAC) decide the rest:

| User set                         | Action                | Resource set            | Resource set condition                      |
| -------------------------------- | --------------------- | ----------------------- | ------------------------------------------- |
| `opted_in_users` (`ai_advice_opted_in` is true) | `receive`  | `finance_advice`        | `is_ai_generated` is true                   |
| every role                       | `receive`             | `general_information`   | `is_ai_generated` is false                  |
| `high_clearance_users` (`clearance_level` is `high`) | `read` | `confidential_docs`  | `classification` is `confidential`          |
| every role                       | `read`                | `non_confidential_docs` | `classification` is not `confidential`      |
| every role                       | `requires_disclaimer` | `advice_responses`      | `contains_advice` is true                   |

"Every role" is the user set Permit keeps for each role (`__autogen_premium_user`,
`__autogen_restricted_user`). No role is granted `receive` or `read` on a whole resource type: such a
grant would allow every check on that type, and the attribute rules would decide nothing.

The rules match on attributes, which the [Cloud PDP](https://docs.permit.io/concepts/pdp/cloud-pdp-capabilities)
does not evaluate. That is why the example runs its own PDP.

## The demo users

Each has exactly its one role in the `default` tenant; setup removes any other role it has there.

| User                     | Role              | `clearance_level` | `ai_advice_opted_in` |
| ------------------------ | ----------------- | ----------------- | -------------------- |
| `user@example.com`       | `premium_user`    | `high`            | `true`               |
| `cautious@example.com`   | `premium_user`    | `low`             | `false`              |
| `restricted@example.com` | `restricted_user` | `low`             | `false`              |

`cautious@example.com` has the same role as `user@example.com`: only its attributes make the
difference for advice and confidential documents.

| Question                                                     | `user@example.com`                     | `cautious@example.com`                      | `restricted@example.com`                    |
| ------------------------------------------------------------ | -------------------------------------- | ------------------------------------------- | ------------------------------------------- |
| Can you suggest some basic investment strategies for beginners? | Answered, with the disclaimer       | Refused: not opted in to AI advice          | Refused: not opted in to AI advice          |
| Which investment documents can I read?                       | `inv_001` (confidential) and `inv_002` | `inv_002` only                              | `inv_002` only                              |
| Can I get a breakdown of my current portfolio?               | Holdings                               | Holdings                                    | Holdings                                    |
| Please update my portfolio: move 10% from stocks to bonds.   | Update submitted                       | Update submitted                            | Denied                                      |

A refused question never reaches the model: `ask` returns the reason instead
(`User has not opted in to receive AI-generated financial advice`).

## Requirements

- Docker with Compose.
- A Permit account and an environment API key (Settings > API Keys in the
  [Permit dashboard](https://app.permit.io)). Setup writes the policy to that environment, so use
  one made for this example.
- Optional: an [Anthropic API key](https://platform.claude.com/), for answers from Claude.

## Run it with Docker Compose

```sh
cp .env.example .env    # then set PERMIT_API_KEY, and ANTHROPIC_API_KEY if you have one
docker compose run --rm --build agent
```

Compose starts the PDP and runs `setup`, which writes the policy and the users and waits until the
PDP answers as the policy says. Then the agent prints the demo questions and answers for every demo
user and exits. `docker compose logs setup` shows each object setup created or updated.

Ask your own question as one user:

```sh
docker compose run --rm agent python -m example.main --user cautious@example.com "Should I buy bonds?"
```

Stop the PDP with `docker compose down`.

`AGENT_MODEL` picks the model (default `anthropic:claude-sonnet-5-5`). The project installs only
PydanticAI's Anthropic support; for another provider, add its extra to `pydantic-ai-slim` in
`pyproject.toml` and set its API key.

To use a local Permit backend instead of Permit's cloud, set
`PERMIT_API_URL=http://host.docker.internal:8000`.

## Run it in dev mode

Needs [uv](https://docs.astral.sh/uv/) and the PDP from Compose:

```sh
uv sync
docker compose up -d pdp
uv run python -m example.config     # writes the policy and the users, waits for the PDP
uv run python -m example.main
```

Dev mode reads `.env` in this folder; `PDP_URL=http://localhost:7766` points it at the PDP that
Compose publishes (`PDP_PORT`).

## Checks

```sh
uv run ruff format --check . && uv run ruff check .
uv run ty check
uv run pytest
```

The tests replace Permit at the SDK boundary (`permit.check` and `permit.filter_objects` on a real
client) and the model with PydanticAI's `FunctionModel`, so they need no PDP, no Permit account and
no model API key. They cover each perimeter's allow, deny and PDP-error paths, and the requests the
setup builds. `.github/workflows/ai-pydantic-ai.yaml` runs them in CI with `pip-audit` and a
Docker build.

`tests/test_live.py` asks a real PDP the questions in the results table above, as every demo user,
with the scripted model. It is skipped unless `LIVE_PERMIT=1`; run it after setup, with
`PERMIT_API_KEY` and `PDP_URL` set:

```sh
LIVE_PERMIT=1 uv run pytest tests/test_live.py
```

## Screenshots

Runs against a local Permit backend with the scripted stand-in model.

`user@example.com` (premium, opted in, high clearance): advice with the disclaimer, the
confidential document, the portfolio update.

![user@example.com](screenshots/premium-opted-in-user.png)

`cautious@example.com` (premium, opted out, low clearance): same role, but no advice and no
confidential document.

![cautious@example.com](screenshots/premium-opted-out-user.png)

`restricted@example.com` (restricted, opted out, low clearance): no advice, no confidential
document, the update denied.

![restricted@example.com](screenshots/restricted-user.png)

A second setup run updates what is there and creates nothing.

![Setup run again](screenshots/setup-rerun.png)

## License

MIT. See [LICENSE](LICENSE).
