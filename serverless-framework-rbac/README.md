# Serverless Framework and Permit.io

A document API on AWS Lambda, built with the [Serverless Framework](https://www.serverless.com/), that asks [Permit.io](https://www.permit.io) before every folder and document action. Attributes (ABAC) decide who may create and read documents of a department, and relations (ReBAC) pass a role on a folder down to the documents in it. It runs on your machine with [serverless-offline](https://github.com/dherault/serverless-offline) and DynamoDB Local, with no AWS account.

[![Engineering Admin Alice creates a document (201), Engineering regular user Bob may not (403), Alice reads hers (200), QA Admin Carol may not (403)](screenshots/transcript-abac.png)](screenshots/transcript-abac.png)

- Users register and log in through the API. The app keeps them in DynamoDB with a bcrypt password hash and signs a one-hour HS256 token. A Lambda authorizer verifies the token on every other route.
- Each user is synced to Permit with two attributes: `department` (such as `Engineering` or `QA`) and `classification` (`Admin` or `regular`).
- Every folder and document is a Permit resource instance. A document in a folder is linked to it with a `parent` relationship, so a role on the folder gives a role on the document.

It started from [permitio/serverless-framework-authorization-example](https://github.com/permitio/serverless-framework-authorization-example) by [Gabriel Manor](https://github.com/gemanor), the code of the blog post [Serverless Authorization in Node.js with the Serverless Framework](https://www.permit.io/blog/serverless-authorization-in-nodejs-serverless-framework).

## What's in it

- **The API** (`src/`, `serverless.yml`): six Lambda functions behind API Gateway, run locally by serverless-offline on http://localhost:3000/dev.
- **DynamoDB Local** (`amazon/dynamodb-local`): the users table, and one table for folders and documents. Its data lives in memory and is gone when the container stops.
- **A local PDP** (`permitio/pdp-v2`), connected to your Permit environment, which makes the decisions.
- **`setup`**: a one-shot service that creates the DynamoDB tables from `serverless.yml` and writes the policy (`scripts/policy.js`) to your Permit environment, then waits until the PDP applies it. It creates what is missing and updates what is there, so it is safe to run again.

| Route                 | Token | What it does                                                                                                                                                                                         |
| --------------------- | ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /auth/register` | none  | Creates the user (`email`, `password` of 8 or more characters, `department`, `classification`, default `regular`) and syncs it to Permit. 409 when the email is taken.                               |
| `POST /auth/login`    | none  | Answers `{ token, department }` for the right password, 401 otherwise.                                                                                                                               |
| `POST /folders`       | yes   | Creates a folder (`name`) and makes the caller its `admin`.                                                                                                                                          |
| `POST /document`      | yes   | Creates a document (`name`, optional `folderId`) in the caller's department, when Permit allows `create`. In a folder, the caller also needs `create` on the folder; the document gets its `parent`. |
| `GET /documents/{id}` | yes   | Answers the document when Permit allows `read` on it, 403 when it does not, 404 when there is none.                                                                                                  |

The token goes in `Authorization: Bearer <token>`. A missing, expired or forged one gets a 401.

## Requirements

- Docker with Compose.
- A Permit.io environment made for this example, and its environment API key (see [Get your API key](https://docs.permit.io/overview/get-api-key)). Setup writes the policy into it.
- For dev mode: Node 24 (see `.nvmrc`) and pnpm through Corepack.
- `curl` and `jq` for the walkthrough below.

## Run it with Docker Compose

```
cp .env.example .env
```

Set `PERMIT_SDK_TOKEN` to your environment API key and `JWT_SECRET` to a random string of 32 or more characters (`openssl rand -base64 32`). Then:

```
docker compose up --build
```

`setup` prints each part of the policy it writes and exits; the API then listens on http://localhost:3000/dev. `APP_PORT`, `PDP_PORT` and `DYNAMODB_PORT` in `.env` move the ports, which are published on 127.0.0.1 only.

## Try it

Register three users and keep their tokens:

```
for u in alice:Engineering:Admin bob:Engineering:regular carol:QA:Admin; do
  IFS=: read -r name dept class <<<"$u"
  curl -s -X POST localhost:3000/dev/auth/register -H 'Content-Type: application/json' \
    -d "{\"email\":\"$name@example.com\",\"password\":\"correct-horse-battery\",\"department\":\"$dept\",\"classification\":\"$class\"}"
done
token() {
  curl -s -X POST localhost:3000/dev/auth/login -H 'Content-Type: application/json' \
    -d "{\"email\":\"$1@example.com\",\"password\":\"correct-horse-battery\"}" | jq -r .token
}
ALICE=$(token alice) BOB=$(token bob) CAROL=$(token carol)
```

**ABAC.** Alice, an Engineering Admin, may create an Engineering document; Bob, who is `regular`, may not. Carol is an Admin of QA, so she may not read Alice's document:

```
DOC=$(curl -s -X POST localhost:3000/dev/document -H "Authorization: Bearer $ALICE" -H 'Content-Type: application/json' -d '{"name":"Design doc"}' | jq -r .id)
curl -X POST localhost:3000/dev/document -H "Authorization: Bearer $BOB" -H 'Content-Type: application/json' -d '{"name":"Notes"}'   # 403
curl localhost:3000/dev/documents/$DOC -H "Authorization: Bearer $ALICE"   # 200
curl localhost:3000/dev/documents/$DOC -H "Authorization: Bearer $CAROL"   # 403
```

**ReBAC.** Alice creates a folder and a document in it. Carol may not read it until she gets the `editor` role on the folder, which `scripts/assign-folder-role.js` gives through the Permit API (you can give it in the Permit console too). The role reaches only the documents in that folder:

```
FOLDER=$(curl -s -X POST localhost:3000/dev/folders -H "Authorization: Bearer $ALICE" -H 'Content-Type: application/json' -d '{"name":"Specs"}' | jq -r .id)
SPEC=$(curl -s -X POST localhost:3000/dev/document -H "Authorization: Bearer $ALICE" -H 'Content-Type: application/json' -d "{\"name\":\"API spec\",\"folderId\":\"$FOLDER\"}" | jq -r .id)
curl localhost:3000/dev/documents/$SPEC -H "Authorization: Bearer $CAROL"   # 403
docker compose run --rm setup node scripts/assign-folder-role.js carol@example.com $FOLDER editor
curl localhost:3000/dev/documents/$SPEC -H "Authorization: Bearer $CAROL"   # 200
curl localhost:3000/dev/documents/$DOC -H "Authorization: Bearer $CAROL"    # 403
```

The PDP takes a moment to receive a new role assignment; repeat the read if it still answers 403.

[![The ReBAC walkthrough: Carol is denied the document in Alice's folder, gets the editor role on the folder, and is then allowed it, but still not a document outside the folder](screenshots/transcript-rebac.png)](screenshots/transcript-rebac.png)

## Run it in dev mode

With the PDP and DynamoDB Local from Compose, and the app on your machine:

```
corepack enable
pnpm install
docker compose up -d pdp dynamodb
pnpm create-tables
pnpm setup-policy
pnpm offline
```

The scripts and serverless-offline read `.env`, whose `PERMIT_PDP_URL` and `DYNAMODB_ENDPOINT` point at the published ports.

## Deploy it to AWS

`serverless.yml` is a full AWS service: the functions, the API Gateway routes, the two DynamoDB tables and the IAM permissions on them. The `serverless` command comes from [osls](https://github.com/oss-serverless/serverless), the open-source fork of Serverless Framework v3, so it needs no Serverless account. With AWS credentials in your environment and `.env` set (leave `DYNAMODB_ENDPOINT` empty, and point `PERMIT_PDP_URL` at a PDP the functions can reach):

```
pnpm exec serverless deploy
```

This was not tried as part of this example: the local run and the tests use serverless-offline and DynamoDB Local only.

## How it works

### The policy

`scripts/policy.js` holds the whole policy; `scripts/setup-permit-policies.js` writes it.

- **Resources.** `Document` (actions `create`, `read`, `delete`; attribute `department`; roles `owner` and `editor`) and `Folder` (the same actions; roles `admin` and `editor`).
- **Relation.** `Document` has a `parent` relation to `Folder`. `Folder#admin` derives `Document#owner`, and `Folder#editor` derives `Document#editor`.
- **User sets.** `QA_department_rules` (department `QA`, classification `Admin`) and `engineering_department_rules` (department `Engineering`, classification `Admin`).
- **Resource set.** `departmental_hierarchy`: documents whose `department` equals the user's.
- **ABAC rules.** Both user sets may `create` and `read` documents in `departmental_hierarchy`.

[![The Roles tab in the Permit console: Document#owner and Document#editor, and Folder#editor and Folder#admin, each deriving one Document role](screenshots/console-roles.png)](screenshots/console-roles.png)

[![The ABAC Rules tab: the two user sets and the Departmental Hierarchy resource set](screenshots/console-abac-rules.png)](screenshots/console-abac-rules.png)

### Where the app asks Permit

- `src/auth/register.js` syncs the user with its attributes. If the sync fails, the user is removed again, so the next try can register.
- `src/handlers/createdocument.js` checks `create` on a `Document` of the caller's department (ABAC), and `create` on the folder when one is given. It then creates the resource instance and either makes the caller its `owner` or links it to the folder.
- `src/handlers/createfolder.js` creates the folder's resource instance and makes the caller its `admin`.
- `src/auth/middleware.js` loads the document and checks `read` on `Document:<id>`, for `src/handlers/getdocument.js`.

The SDK writes users, instances and role assignments through the PDP (`proxyFactsViaPdp`) and waits up to 10 seconds for them to reach it, so a check right after a write sees it.

[![The Directory in the Permit console: Alice owns her document, and Carol is editor of Alice's folder](screenshots/console-users.png)](screenshots/console-users.png)

### Running locally, and what to keep off the internet

serverless-offline runs the authorizer, but it also honours an `sls-offline-authorizer-override` header and serves Lambda's invoke API (`/2015-03-31/functions/<name>/invocations`), which call the functions without the authorizer. Both are for development only: that is why Compose publishes the app on 127.0.0.1. Deployed to AWS, neither exists.

## Changes from the original

- **Upgraded:** Node 24 and the `nodejs24.x` runtime, AWS SDK v3 (from v2), `permitio` 2.7.7, `pdp-v2` 0.9.17, and [osls](https://github.com/oss-serverless/serverless) with serverless-offline in place of the Serverless v3/v4 CLI and its dashboard `org`/`app`. The handlers are ES modules with JSDoc types, checked by `tsc`.
- **Runs without AWS:** DynamoDB Local through `DYNAMODB_ENDPOINT`, tables created from `serverless.yml`, and the IAM resources taken from the stack instead of `${aws:accountId}`.
- **Security fixes:**
  - Tokens were signed and checked with the user's email as the key, so anyone could forge one. They now use `JWT_SECRET` (32 or more characters) and only HS256.
  - Registering an existing email overwrote that user and its password. It now answers 409.
  - The authorizer logged the whole request, token included, and allowed only the method it was called for, which API Gateway's authorizer cache turned into wrong denials. It now logs nothing about the token and allows the stage.
  - Login answers the same way, in about the same time, for an unknown email and a wrong password.
  - The old repository's `docker-compose.yml` held an environment API key. This one reads it from `.env`.
- **Other fixes:** errors are logged and answered as 500 instead of being swallowed, responses carry a CORS header, a document is found whether or not it is in a folder, creating a document in a folder checks the folder, and the setup can run again. The setup script's file name and the resource set's key were misspelled; they are now `scripts/setup-permit-policies.js` and `departmental_hierarchy`.

## Checks

Lint (oxlint, oxfmt, and strict TypeScript over the JavaScript through its JSDoc) and test:

```
pnpm lint
pnpm test
```

The unit tests run the handlers, the authorizer and the setup with DynamoDB and Permit replaced at their client boundary. `pnpm fix` applies the fixes both tools can make. CI runs these, the API test below, a dependency audit and the Docker build on every push and pull request that changes this folder (`.github/workflows/serverless-framework-rbac.yaml`).

### Tests: the API smoke test

`e2e/api.spec.js` is a Playwright test that drives the API through serverless-offline: register, login, the 401s for a missing and a forged token, the ABAC allow and deny, folder documents before and after the folder role, and 404s.

```
docker compose up -d dynamodb
DYNAMODB_ENDPOINT=http://127.0.0.1:8001 pnpm test:e2e
```

It needs no Permit key and no AWS. `e2e/mock-permit.js` answers the PDP checks and the Permit API calls, deciding from `scripts/policy.js`, and Playwright starts it and serverless-offline itself. To run the walkthrough against your real Permit environment, use Compose as above.

## License

This folder is covered by the repository's MIT license. The original repository had no license file.
