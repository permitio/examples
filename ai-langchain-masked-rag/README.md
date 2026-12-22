# Partial access and a permission-aware chat with LangChain and Permit.io

[![The products page in light and dark appearance, as Callum Reyes sees it: released and announced products masked, unreleased ones name only](screenshots/hero-light-dark.png)](screenshots/hero-light-dark.png)

A product catalog where each person sees each record at one of three levels, **Full**,
**Masked** or **Name only**, decided by an attribute-based (ABAC) and relationship-based (ReBAC)
policy in [Permit.io](https://www.permit.io). A chat assistant built on
[`langchain-permit`](https://github.com/permitio/integrations/tree/main/langchain-permit) answers from the same records at
the same levels: a value the person may not see is never in the model's prompt.

The company is Dapplewren Toy Co., a made-up toy maker with three product lines (soft toys, kites
and tabletop games). Each line has a product in shops, one that has been announced and one that is
still secret, plus documents about them: design briefs, costing sheets, test reports.

## What you will see

| Level         | A product shows                                                     | A document shows            |
| ------------- | ------------------------------------------------------------------- | --------------------------- |
| **Full**      | Everything, unit cost, margin and supplier included                 | Title, summary and body     |
| **Masked**    | Description, age range, retail price, launch year; the rest hidden  | Title and summary           |
| **Name only** | Name, line and stage                                                | Title, type and its product |
| No access     | Not listed; its page answers 404, the same as a key that is unknown | Not listed; its page is 404 |

A hidden field shows as a hatched bar with no value behind it; its tooltip says why it is hidden.
The page HTML and the API response hold no hidden value, and neither does the chat's prompt.

## Run it

You need Docker with Compose, and the API key of an **empty** Permit environment made for this
example: setup writes its policy into that environment. On Permit's
[Projects page](https://app.permit.io/projects), open the environment's menu and choose **Copy API
Key**.

```sh
cp .env.example .env    # then set PERMIT_API_KEY
docker compose up --build
```

Open <http://localhost:3000>. The first run downloads the local model and the embedding model
(about 1 GB, kept in a Docker volume), and the chat runs on your CPU: an answer takes a few seconds
to a minute, depending on the machine.

`docker compose up` starts these services:

| Service       | What it does                                                                                   |
| ------------- | ---------------------------------------------------------------------------------------------- |
| `pdp`         | Permit's policy decision point (`permitio/pdp-v2`). The API asks it every permission question  |
| `setup`       | One shot: applies `terraform/main.tf`, writes the users, records and roles, waits for the PDP  |
| `ollama`      | The local model, `qwen2.5:1.5b`, and the embedding model, `all-minilm:22m`                     |
| `ollama-pull` | One shot: downloads the two models                                                             |
| `api`         | FastAPI: records at each person's level, sharing, the search index and the chat                |
| `web`         | Next.js: the pages. It holds no data and no Permit key; it sends the chosen persona to the API |

Only `web` publishes a port, on `127.0.0.1`.

## Take the tour

Pick a persona with the switcher in the header. Each one shows one rule.

| Persona         | Job                    | What decides their access                                                  |
| --------------- | ---------------------- | -------------------------------------------------------------------------- |
| Callum Reyes    | Retail account manager | An employee: masked on what is public, name only on what is secret         |
| Ines Marchetti  | Kite designer          | Her `lines` attribute is `["kites"]`: the secret kite is masked for her    |
| Noor Haddad     | Finance analyst        | `department` is `finance`: full on every product                           |
| Odalys Ferreira | Plush line lead        | `lead` of the three plush products: full on them, owner of their documents |
| Sefa Matagi     | Freelance illustrator  | A contractor, and `collaborator` on one secret product                     |

1. **Callum**, Products. Nettlekin Hedgehog is **Masked**: description and price show, unit cost,
   margin and supplier are hatched bars, and the launch shows its year only. Humblerook is **Name
   only**. Hover or focus a bar: the tooltip says the field needs Full access.

   [![Callum's products page with the tooltip of a hidden unit cost](screenshots/products-callum-withheld-tooltip.png)](screenshots/products-callum-withheld-tooltip.png)

2. **Noor**. Every product is **Full**, numbers included. On the Humblerook page the costing sheet
   is the one document listed for her.
3. **Ines**. Driftlark Parafoil, the secret product of her own line, is **Masked**. Humblerook and
   Kettlequarrel, secret products of other lines, are **Name only**: the same rule with a different
   attribute value.
4. **Sefa**, then Humblerook. She sees seven products, not nine: Driftlark Parafoil and
   Kettlequarrel are not listed. Humblerook is **Masked** because she is a collaborator on it, and
   its three documents are listed by title only.

   [![Humblerook as Sefa sees it: masked, with three documents at name only](screenshots/product-sefa-masked.png)](screenshots/product-sefa-masked.png)

5. **Sefa**, Assistant: "What is the Humblerook made of, and what does it cost to make?" The answer
   describes the toy from the masked record and says the cost is withheld. **Given to the model**
   lists Humblerook at Masked and its documents at Name only. Open **What the model saw**: no cost
   and no supplier.

   [![Sefa's answer: the cost is withheld](screenshots/assistant-sefa-cost-withheld.png)](screenshots/assistant-sefa-cost-withheld.png)

6. **Odalys**, open "Humblerook design brief", share it with Sefa Matagi at level **Full**. Sefa
   appears under **Shared with**.

   [![Odalys shares the design brief with Sefa at Full](screenshots/document-odalys-shares-brief.png)](screenshots/document-odalys-shares-brief.png)

7. **Sefa**, open the brief: its body is readable now. Ask the same question again: the answer
   gives the fabric from the brief, and still withholds the cost, because the costing sheet is
   still title only for her.

   [![Sefa's answer after the share: the fabric, and still no cost](screenshots/assistant-sefa-after-share.png)](screenshots/assistant-sefa-after-share.png)

8. **Noor**, then **Callum**, Assistant: "What are the unit cost and margin of the Humblerook?"
   Noor gets $9.52 and 66.0%, from records at Full. Callum's answer has no numbers: the model only
   received Humblerook's name, line and stage.
9. **Callum**, open **What the model saw**. The Humblerook passage holds its name, line and stage
   and the names of the fields withheld from him, nothing else. The model was never given the
   numbers.

The chat runs a small model on your CPU, so its wording varies and it can mix records up or guess
wrongly. What it cannot do is reveal a hidden value: it is only given the passages the person may
see. A question that tries to talk it into revealing more fails for the same reason.

## How it works

### One action per access level, highest wins

`product` and `document` both have three actions: `view_full`, `view_masked` and `view_name`.
Every grant in the policy, whether an ABAC rule or a role, gives exactly one of them. The API asks
the PDP about all three and uses the highest one allowed; none allowed means no access.

The policy decides **which** level a person has. The code (`api/app/redaction.py`) decides **what
a level shows**, from the table in [What you will see](#what-you-will-see). So the policy editor
shows the levels as columns, the audit log names the level in each decision, and two grants on one
record never conflict: the higher one wins.

### ABAC on products

Products have the attributes `line` and `stage`; users have `department`, `lines` and
`employment`. Read a cell as "this user set gets this level on this resource set":

| User set                                                    | Released products | Announced products | Unreleased products |
| ----------------------------------------------------------- | ----------------- | ------------------ | ------------------- |
| Finance team (`department` is `finance`)                    | Full              | Full               | Full                |
| Employees (`employment` is `employee`)                      | Masked            | Masked             | Name only           |
| Members of the product's line (`lines` contains the `line`) |                   |                    | Masked              |
| Contractors (`employment` is `contractor`)                  | Masked            | Name only          |                     |

"Members of the product's line" compares a user attribute with an attribute of the product being
checked:

```hcl
conditions = jsonencode({
  allOf = [{ "user.lines" = { array_contains = { ref = "resource.line" } } }]
})
```

[![The user sets and resource sets in the Permit console](screenshots/permit-abac-rules.png)](screenshots/permit-abac-rules.png)

### ReBAC on products and documents

| Role                      | Gives                | Held by, in the seed                                        |
| ------------------------- | -------------------- | ----------------------------------------------------------- |
| `product#lead`            | `view_full`          | Odalys, on the three plush products                         |
| `product#collaborator`    | `view_masked`        | Sefa, on Humblerook                                         |
| `document#owner`          | `view_full`, `share` | Ines, on her wind test report; Odalys, derived (below)      |
| `document#full_reader`    | `view_full`          | Noor, on the two costing sheets; anyone shared with at Full |
| `document#summary_reader` | `view_masked`        | Callum, on the Mossby Otter launch plan; shares at Summary  |
| `document#title_reader`   | `view_name`          | Sefa, derived (below)                                       |

Each document has its product as `parent`. Two role derivations follow that relation: a product's
`lead` is `owner` of its documents, and a product's `collaborator` is `title_reader` of them.
Sharing a document assigns `full_reader` or `summary_reader` on that one document; removing the
share removes the role. Only a person with `share` on the document (its owners) sees the sharing
panel.

[![The collaborator and full reader roles in the Permit console's policy editor](screenshots/permit-policy-roles.png)](screenshots/permit-policy-roles.png)

The full access matrix, at the seed and after each share, is
[`api/e2e/expected_matrix.json`](api/e2e/expected_matrix.json). Setup waits until the PDP gives
every level in it, and the tests check the app against it.

### Render, then index

At start the API renders every record at every level and embeds each rendering into the vector
store of its type and level: six LangChain `InMemoryVectorStore`s, one each for products and
documents at `full`, `masked` and `name`. A masked passage looks like this:

```text
Product: Humblerook
Line: plush
Stage: unreleased
Description: A plush rook with glossy charcoal feathers and wings that wrap into a hug.
Age range: 3+
Retail price: $28.00
Launch year: 2027
Withheld: unit cost, margin, supplier, exact launch date.
```

A search in the masked product store cannot match on a unit cost, because no unit cost was ever
embedded there. The `Withheld:` line names fields, never values, so the model can say a value is not
available instead of guessing one.

### One chat question

1. **Documents**: one `PermitSelfQueryRetriever` per level, run at the same time. Each asks the
   PDP which documents the person has `view_<level>` on (derived roles included), searches only
   those IDs in that level's store, and raises if a result is not one of them. LangChain has no
   self-query translator for `InMemoryVectorStore`, so `PassageFilterTranslator` in `index.py`
   turns the retriever's filter (`record_id` in the permitted IDs) into the store's filter
   function.
2. **Products**: one `bulk_check` of 27 checks (nine products, three actions, the product's `line`
   and `stage` attached) gives each product's level; each level's store is searched for those
   products only.
3. **Merge**: a record found at two levels keeps the higher one; at most eight passages.
4. **Gate**: `LangchainPermissionsCheckTool` checks each passage again, for the level written on
   the passage itself. A passage is kept only if the answer is exactly allowed, so a wrong index or
   a grant removed in the meantime drops it, and so does a PDP that cannot be reached.
5. No passage left: a fixed answer, with no model call.
6. The prompt is the instructions, the passages and the question. It holds no user name and no
   user attribute.

Documents go through the retriever because their access comes from roles, which the retriever
reads. Products go through `bulk_check` because their access comes from ABAC rules on the product's
attributes, which the retriever does not pass to the PDP. The product pages and the chat get their
levels from the same function (`api/app/access.py`) and their text from the same renderer, and a
test checks that both agree for every persona.

If the PDP cannot be reached the API answers 503: it never falls back to an unfiltered search. If
the model cannot be reached it answers 502, naming `LLM_BASE_URL`.

## Use another model

The chat and the embeddings use an OpenAI-compatible endpoint. To use a hosted one, remove
`COMPOSE_PROFILES=local-llm` from `.env` and set:

```sh
LLM_BASE_URL=https://api.example.com/v1
LLM_API_KEY=...            # keep it in .env only
LLM_MODEL=...
EMBEDDING_MODEL=...
```

With a hosted endpoint, see the [limits](#limits): the embedding endpoint receives every level's
text.

## Use a Permit backend on your machine

If you run Permit's backend locally on port 8000, point the PDP and setup at it in `.env`:

```sh
PERMIT_API_URL=http://host.docker.internal:8000
```

The PDP is the `pdp` container either way. Sharing writes role assignments through it, which the
container PDP serves and Permit's cloud PDP does not.

## Reset the demo

```sh
docker compose run --rm setup
```

Setup is safe to run again: Terraform finds nothing to change, and the seed removes every share
that is not in it, so the matrix is back to its starting state.

## Tests

The API tests run with no network: a stand-in PDP replays decisions recorded from a real one, and
a fake model records the prompts it receives.

```sh
(cd api && uv sync && uv run pytest)      # API: levels, redaction, pages, sharing, index, chat
(cd web && pnpm install && pnpm test)     # web: the hidden-field bar, cookies, the API client
```

`api/tests/test_prompt.py` asks every persona's questions and checks that no value hidden from that
persona reaches the prompt or the passages the API returns, before and after a share. When
nothing the person may see matches, the API gives the fixed answer and calls no model.

### End to end, with the stand-in PDP

```sh
docker compose --env-file e2e/e2e.env -f docker-compose.yml -f e2e/compose.yml up -d --build --wait
(cd web && pnpm install && pnpm exec playwright install chromium && pnpm test:e2e)
```

[`e2e/compose.yml`](e2e/compose.yml) swaps the PDP and the model for the stand-ins in `api/e2e/`
and skips setup's writes, so no Permit account and no model download are needed. The Playwright
test opens every persona's pages and checks the levels and that the page holds no hidden value,
shares the design brief with Sefa and checks what her chat prompt contains. CI runs it, then runs
it again against a PDP that allows everything
([`e2e/compose.break.yml`](e2e/compose.break.yml)) and requires it to fail.

### Against a real PDP

With the app running (`docker compose up`):

```sh
docker compose run --rm record-fixture --check
```

It checks every level in the matrix, the share scenario through the API (share at Summary, then
Full, then remove; a person without `share` gets 403, one who cannot see the document 404) and the
reset, against the real PDP and your Permit environment. Without `--check` it then rewrites
[`api/e2e/pdp_fixture.json`](api/e2e/pdp_fixture.json), the recording the stand-in PDP replays.
Run it after any change to `terraform/main.tf`, the seed or `data/`.

## Limits

- **The persona switcher is not authentication.** The web app sends the chosen persona to the API
  in a header, on the Compose network only. A real app takes the user from its login.
- **The embedding endpoint sees every level's text**, because every level is embedded. The chat
  model sees only the person's. With a hosted embedding endpoint, that endpoint receives the
  confidential fields.
- **A share reveals the name of the document's product.** Each document lists its product by name.
- **Sized for a demo.** The retriever filters by a list of IDs and the product levels come from one
  bulk check; both are fine for 17 records. For large data sets, see Permit's
  [data filtering](https://docs.permit.io/how-to/enforce-permissions/data-filtering).
- **The index is in memory** and is rebuilt at every start.

## Layout

```text
ai-langchain-masked-rag/
  docker-compose.yml  .env.example
  data/        personas.json  products.json  documents.json  assignments.json
  terraform/   main.tf  .terraform.lock.hcl      the policy: resources, actions, sets, rules, roles
  api/         FastAPI, Python 3.13
    app/       redaction.py  access.py  index.py  chat.py  main.py  setup.py
    tests/     pytest
    e2e/       mock_pdp.py  mock_llm.py  pdp_fixture.json  record_fixture.py  expected_matrix.json
  web/         Next.js 16, React 19, Tailwind CSS 4
    app/  components/  lib/
    e2e/       Playwright
  e2e/         compose.yml  compose.break.yml  e2e.env
```

`data/` is the one source of the records, the seed and the tests. The UI components in
`web/components/ui/` were added with the shadcn CLI 4.24.1.
