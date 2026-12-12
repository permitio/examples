# React feature flags with ReBAC

A document manager whose React UI turns each button on or off from what [Permit.io](https://www.permit.io) allows the current user, with [permit-fe-sdk](https://github.com/permitio/permit-fe-sdk) and [CASL](https://casl.js.org). Users get roles on a document **category**, and Permit derives their role on every **document** in it (relationship-based access control, ReBAC). The Express server asks Permit again before every protected action, so hiding a button is never the only check.

This is the app from the Permit blog post [How to Implement Dynamic React Feature Flags](https://www.permit.io/blog/dynamic-react-feature-toggling-2024-guide), moved here from [permitio/react-feature-flag-rebac](https://github.com/permitio/react-feature-flag-rebac) (see [Origin](#origin)).

Built with React 19, Vite, React Router, Tailwind CSS 4 and Radix UI, `permit-fe-sdk` with CASL in the browser, and Express with the `permitio` SDK on the server, with a local Permit PDP in Docker Compose.

[![Lisa, an Editor of Finance, on the Finance Documents page: the Create document and Edit documents flags are on, Manage members is off, so Create Document and the edit buttons show and Add Member does not](screenshots/editor-finance.png)](screenshots/editor-finance.png)

## What it shows

- **Feature flags from ReBAC**: Create Document, Add Member, and each document's Read and Edit buttons are flags. Each one is a Permit check on an exact resource instance, such as `create-document` on `Category:finance` or `edit` on `Document:budget_report`.
- **Role derivation**: nobody has a role on a document. A document's `parent` relation to its category passes the category role down: a category Admin or Editor is an Editor of every document in it, a category Viewer is a Viewer. A new document follows its category's roles as soon as it is created.
- **permit-fe-sdk and CASL**: the app loads every flag it needs in one request (`loadLocalStateBulk`), then reads them without calling the server again, through `permitState.check()` and CASL's `<Can>`.
- **Backend enforcement**: every API route asks the PDP before it runs. A user who calls the API directly gets the same answer the UI implied.

## The personas

There is no sign-in. The header's **Signed in as** switcher stands in for it: the app acts as the user you pick, and sends that user's key with every request. The setup service creates these users and their category roles in the `default` tenant:

| User                | Finance | HR     | Sees                                                                  |
| ------------------- | ------- | ------ | --------------------------------------------------------------------- |
| `admin@example.com` | Admin   | Admin  | Both categories, every button, including Add Member                   |
| `lisa@example.com`  | Editor  |        | Finance: creates and edits documents. HR is locked                    |
| `emma@example.com`  |         | Viewer | HR: reads documents, with no create or edit button. Finance is locked |
| `john@example.com`  |         |        | Nothing, until an admin adds him to a category with **Add Member**    |

Category roles and what they allow:

| Category role | On the category                                                 | On each document in it      |
| ------------- | --------------------------------------------------------------- | --------------------------- |
| Admin         | list-documents, create-document, rename, delete, manage-members | Editor: read, edit, comment |
| Editor        | list-documents, create-document, rename                         | Editor: read, edit, comment |
| Viewer        | list-documents                                                  | Viewer: read                |

## Requirements

- Docker with Compose.
- A Permit.io environment made for this example, and its API key (Permit dashboard: **Settings > API Keys**). The setup service writes this example's policy and demo users into it, so don't use an environment you need for anything else.
- For dev mode: Node 24 (see `.nvmrc`) and pnpm (`corepack enable`).

## Run it with Docker Compose

1. `cp .env.example .env` and set `PERMIT_API_KEY` in `.env`.
2. `docker compose up --build`
3. Open http://localhost:3000.

Compose starts three services:

- **`pdp`**: Permit's policy decision point (`permitio/pdp-v2`), connected to your environment, on port 7766. The server sends every check to it.
- **`setup`**: writes the policy, the demo users, the category and document instances, their `parent` relationships and the starting role assignments through Permit's API (`setup/setup.ts`), then exits. It is safe to re-run (`docker compose run --rm setup`), and a re-run takes back any role the demo gave since, such as John's.
- **`app`**: the Express server, serving the API and the built React app, started once `setup` has finished and the PDP is healthy.

`APP_PORT` and `PDP_PORT` in `.env` change the host ports. To use a Permit backend running on this machine, set `PERMIT_API_URL=http://host.docker.internal:8000`.

The app keeps its documents in memory, so a restart brings back the three demo documents. Stop it with `docker compose down`.

## Run it in dev mode

1. `cp .env.example .env` and set `PERMIT_API_KEY`. Leave `PERMIT_PDP_URL=http://localhost:7766`.
2. `corepack enable && pnpm install --frozen-lockfile`
3. Start only the PDP: `docker compose up -d pdp`
4. Write the policy and the demo data: `pnpm seed`
5. Start the server: `pnpm dev`, then open http://localhost:3000. It serves the API and the React app through Vite, reloads the page on client changes and restarts on server changes.

## Walk through it

1. As **Ada Admin**, both categories are open, and the Finance page shows every button.
2. Switch to **Emma Viewer**. Finance is locked: Permit denies `list-documents` on `Category:finance`. In HR she can read Employee Salaries, and every other flag is off.
3. Open http://localhost:3000/categories/finance as Emma: the page checks the flag and shows the message from the blog post, "You don't have access to view documents in this category". The API answers 403 as well.
4. Switch to **Lisa Editor**, open Finance and create a document. Its Edit button shows at once: the server created the `Document` instance and its `parent` relationship to `Category:finance`, and Permit derived Lisa's Editor role on it. Lisa has no Add Member button, and the API refuses her if she tries.
5. Switch back to **Ada Admin**, open Finance, choose **Add Member** and make **John Newcomer** a Viewer. As John, Finance now opens read-only.

| Emma, a Viewer of HR                                                                                                                                    | Emma reads an HR document                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| ![Emma's categories: HR Documents open, Finance Documents locked because Permit denies list-documents on Category:finance](screenshots/viewer-home.png) | ![Emma on HR Documents: every flag is off, the Employee Salaries document is open in a dialog](screenshots/viewer-hr-read.png) |

| Emma is denied Finance                                                                                                         | Ada adds John to Finance                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| ![Emma on the Finance page: "You don't have access to view documents in this category"](screenshots/viewer-finance-denied.png) | ![Ada's Add a member dialog on Finance: john@example.com is now Viewer of finance](screenshots/admin-members.png) |

## How it works

### The policy

`setup/policy.ts` defines two resources. `Category` has the actions `list-documents`, `create-document`, `rename`, `delete` and `manage-members`, and the roles Admin, Editor and Viewer. `Document` has `read`, `edit`, `comment` and `delete`, a `parent` relation to `Category`, and two roles that are only ever derived:

```ts
Editor: {
  permissions: ['comment', 'edit', 'read'],
  granted_to: {
    users_with_role: [
      { role: 'Admin', on_resource: 'Category', linked_by_relation: 'parent' },
      { role: 'Editor', on_resource: 'Category', linked_by_relation: 'parent' },
    ],
  },
},
```

Each document has a relationship tuple `Category:<id>` `parent` `Document:<id>`, and each user's role is assigned on a category instance (`Category#Editor` on `Category:finance`). The Permit console shows the result:

![The Permit console's policy table: Category#Admin, Category#Editor and Category#Viewer with their category actions, and Document#Editor and Document#Viewer with their document actions](screenshots/permit-policy.png)

![The Permit console's Roles tab: Category#Editor derives Document#Editor if the category is the parent of the document](screenshots/permit-derivation.png)

![The Permit console's instances: the finance and hr categories and the documents in them, each with its relationships](screenshots/permit-instances.png)

### The frontend

`client/lib/permit.ts` builds the list of every flag the UI needs, on exact instances: three per category and two per document on screen. `getAbility()` sends them to the server in one request with permit-fe-sdk's `loadLocalStateBulk`, keeps the client as `permitState`, and turns the answers into CASL rules (`getCaslJson()`). permit-fe-sdk loads only once per page, so `getAbility()` calls `reset()` first; the app reloads when you switch users and when the documents on screen change.

Components then read the stored answers. The category page asks `permitState.check('list-documents', 'Category:<id>', {})` before it fetches documents, and the buttons sit inside `<Can I="edit" a="Document:<id>">`. The **Feature flags for you** panel shows the same answers.

### The server

- `server/permissions.ts` is permit-fe-sdk's bulk endpoint: `POST /api/permissions?user=<key>` with `{ resourcesAndActions }` asks the PDP with `bulkCheck` and answers `{ permittedList }`.
- `server/categories.ts` lists the categories with a `list-documents` check each, returns a category's documents only after the same check, creates documents after a `create-document` check, and adds members after a `manage-members` check. Creating a document writes its `Document` instance and its `parent` tuple to Permit, then waits until the PDP allows the creator to read it, so the new document's flags are right when the page reloads them.
- `server/documents.ts` checks `read` or `edit` on the `Document` instance itself. Nobody has a role on it directly; the PDP derives it from the parent category.

The blog post's files map to these:

| In the blog post and the original repo        | Here                                           |
| --------------------------------------------- | ---------------------------------------------- |
| `backend/permitInstance.js`                   | `server/permit.ts`                             |
| The Express `GET /api/categories` route       | `server/categories.ts`                         |
| The frontend's `lib/permit.ts` (`getAbility`) | `client/lib/permit.ts`                         |
| `pages/categories/[categoryId].tsx`           | `client/pages/category.tsx`                    |
| The policy, set up in the Permit dashboard    | `setup/policy.ts`, written by `setup/setup.ts` |

## Origin

This example comes from [permitio/react-feature-flag-rebac](https://github.com/permitio/react-feature-flag-rebac) by Gabriel Manor ([@gemanor](https://github.com/gemanor)), the companion repo of his post [How to Implement Dynamic React Feature Flags](https://www.permit.io/blog/dynamic-react-feature-toggling-2024-guide). It keeps the post's model, flags and flow. Changes from the original:

- One Express server serves the API and a Vite React app; the original had a Next.js frontend and a separate Express backend on hardcoded `localhost` ports.
- A user switcher replaces Clerk sign-in, so the example needs no Clerk account.
- A setup service writes the policy, instances, relationships and roles; the original asked you to build them in the dashboard. Compose runs a local PDP.
- Adding members needs a new `manage-members` action, held only by category Admins. The original gated it on `create-document`, so an Editor could make anyone an Admin.
- Fixed: the document routes used an undefined variable; the frontend called a bulk permissions endpoint the server didn't have; the server had no routes to create documents or add members; an update could change a document's id and category; permit-fe-sdk was never reset, so switching users kept the old flags.
- The original's Delete button called a route the server didn't have. No role may delete a document in the policy, so this version has no Delete button.

## Checks

Lint (oxlint, oxfmt, strict TypeScript) and test:

```
pnpm lint
pnpm test
```

`pnpm fix` applies the fixes both tools can make. Comments wrap at 100 columns: oxfmt rewraps JSDoc comments, and a local oxlint rule, `tools/comment-width.ts`, rewraps `//` comments.

The tests serve the API in-process against a fake Permit client that decides from the demo policy, so they need neither a PDP nor a Permit account. They cover every route's allow, deny and error paths, the permit-fe-sdk endpoint (with the real permit-fe-sdk and CASL), the setup script, and the ReBAC evaluator the fakes use.

### Browser tests

`e2e/smoke.spec.ts` drives the built app in Chromium (1440×900) with [Playwright](https://playwright.dev): the admin sees both categories; Emma reads HR, has no create or edit button and is denied Finance; Lisa creates a document, can edit it at once and edits another; an admin adds John as a Viewer, and John can then read Finance but not edit it. Switching users while a page still loads shows the new user its own flags, not the previous user's. Any console error or uncaught exception fails the test.

The tests need no Permit account and no `.env`: Playwright builds the app and starts the server against `e2e/mock-permit.ts`, which stands in for both the PDP (`/allowed`, `/allowed/bulk`) and the parts of Permit's API the server writes to (instances, relationship tuples, role assignments). It decides from `setup/policy.ts` with a small ReBAC evaluator (`e2e/rebac.ts`), so new documents and new members follow the same derivations as in Permit.

```
pnpm exec playwright install chromium   # once
pnpm test:e2e
```

On a failure, Playwright keeps a screenshot and a trace in `test-results/`; open a trace with `pnpm exec playwright show-trace <trace.zip>`.

CI runs the unit tests, the browser tests, a dependency audit and the Docker build on every push and pull request that changes this folder (`.github/workflows/react-feature-flags-rebac.yaml`). Install the repository's prek hooks to run the same checks before each commit (see the [repository README](../README.md)).

## Dependencies

`pnpm-workspace.yaml` overrides two transitive dependencies to versions that fix open advisories: `permit-fe-sdk`'s axios, and the `pino-pretty` that `permitio` pulls in (for its `help-me` and `glob`).
