# Import Auth0 users and roles into Permit.io

A Python script that imports the users you already have in [Auth0](https://auth0.com), with their
Auth0 roles, into [Permit.io](https://www.permit.io). It is a one-time import: to sync users as they
sign in, see [Auth0 and Permit integration](https://docs.permit.io/authentication/auth0/permit-integration).

This is the script from the docs guide
[Sync Auth0 Users and Roles](https://docs.permit.io/authentication/auth0/auth0-sync-script), which
also shows how to get the Auth0 token and export the users.

## What it does

`sync_users.py` does everything in one run:

1. Reads a CSV export of your Auth0 users, and checks that the Permit tenant exists.
2. Compares the roles in your Auth0 tenant with the role keys in your Permit environment. If some are
   missing in Permit, it lists them and asks whether to create them.
3. For each user in the CSV file, reads the user's roles from the Auth0 Management API, syncs the user
   to Permit with the Auth0 `user_id` as the user key, and assigns each role in the tenant you chose.

It is safe to run again: a second run finds the same users, roles and assignments and changes
nothing. It never deletes or unassigns anything, so a role you take away in Auth0 stays in Permit.

## Requirements

- [uv](https://docs.astral.sh/uv/), which installs Python 3.13 and the dependencies.
- A Permit.io environment and its environment API key (Settings > API Keys in the
  [Permit dashboard](https://app.permit.io)).
- An Auth0 Management API token with the scopes `read:users`, `read:roles` and
  `read:role_members`.
- A CSV export of the Auth0 users with the columns `email`, `user_id`, `given_name` and
  `family_name`. Other columns are ignored. `users.example.csv` shows the format. Auth0's
  [bulk user export](https://auth0.com/docs/manage-users/user-migration/bulk-user-exports) is not
  available on its Free plan; a CSV file you write yourself works too.

## Run it

```sh
git clone https://github.com/permitio/examples.git
cd examples/auth0-user-sync
cp .env.example .env    # then set PERMIT_SDK_TOKEN, AUTH0_DOMAIN and AUTH0_MGMT_ACCESS_TOKEN
uv run python sync_users.py --csv_file users.csv
```

The script asks for what you leave out:

| Option         | What it is                                                             |
| -------------- | ---------------------------------------------------------------------- |
| `--csv_file`   | The path of the CSV file                                               |
| `--tenant_key` | The Permit tenant to assign the roles in. Press Enter to use `default` |
| `--yes`        | Creates the missing roles without asking, for a run without a terminal |

A run with two missing roles, where one user is no longer in Auth0:

```
Tenant key [default]:
Auth0 roles that are missing in Permit:
  admin (key: admin)
  Sales Team (key: Sales-Team)
Create them? [y/N]: y
[1/3] auth0|64b000000000000000000001: synced, 2 role(s)
[2/3] auth0|64b000000000000000000002: synced, 1 role(s)
[3/3] auth0|64b000000000000000000003: FAILED, Auth0 answered 404: The user does not exist.
Roles created: 2. Users synced: 2, failed: 1.
Error: Some users were not synced. Fix the errors above and run the script again.
```

A user that fails does not stop the others. The exit code is 0 only when every user was synced.

The Auth0 token can read your users. Delete `.env` and the CSV file after the import; both are in
`.gitignore`.

## Good to know

- **Role keys.** The Permit role key is the Auth0 role name. A Permit key holds only letters, digits,
  `-` and `_`, so any other characters become a `-`: `Sales Team` gets the key `Sales-Team`. A name
  with none of the allowed characters gets the Auth0 role ID as its key. If two Auth0 roles would get
  the same key, the script stops before it writes anything.
- **New roles have no permissions.** Set what they may do in the
  [policy editor](https://app.permit.io/policy-editor). Roles that Permit already has are not changed.
- **Only roles assigned to the user directly** are read, not those from Auth0 groups or
  Organizations.
- **The quotes in the export.** Auth0 puts a single quote before each value in a CSV export
  (`'auth0|123`), to protect spreadsheets from formulas. The script removes it.
- **Empty names and emails** are left out, and Permit keeps the value it has.
- **User IDs** may hold letters, digits and `| @ + - . _` in Permit. A user whose Auth0 `user_id` has
  any other character is reported as failed.
- **Rate limits.** The script sends one request at a time. When Auth0 answers 429, it waits until the
  limit resets and tries again, up to 5 times. An import of many users takes a while: each user needs
  one request to Auth0, one to Permit, and one more to Permit per role.
- **An expired token** stops the run. Get a new one and run the script again.

## Checks

```sh
uv run prek run --all-files    # the lockfile, ruff, ty and pytest, as in CI
uv run pytest                  # only the tests
```

The tests run the whole command with the real Auth0 and Permit SDKs. Only the network is faked:
`tests/fakes.py` answers like the Auth0 Management API and the Permit API.

CI runs these checks and a `pip-audit` of `uv.lock` on every push and pull request that changes this
folder (`.github/workflows/auth0-user-sync.yaml`).

## Credits

First published in [permitio/admin-scripts](https://github.com/permitio/admin-scripts).

## License

This folder is licensed under Apache-2.0 (see [LICENSE](LICENSE)); the rest of the repository is MIT.
