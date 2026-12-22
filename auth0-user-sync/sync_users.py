"""Import Auth0 users and their Auth0 roles into Permit.

Reads the users from an Auth0 CSV export, creates the Auth0 roles that Permit does not have, then
syncs each user and assigns their roles in one Permit tenant. It never deletes or unassigns
anything, so it is safe to run again.

    uv run python sync_users.py --csv_file users.csv
"""

import csv
import re
from collections.abc import Iterator
from pathlib import Path

import click
import httpx
from auth0.management import ManagementClient
from auth0.management.core.api_error import ApiError as Auth0ApiError
from auth0.management.types import Role
from permit import PermitError, PermitNotFoundError, RoleAssignmentCreate, RoleCreate, UserCreate
from permit.sync import Permit
from pydantic import Field, SecretStr, ValidationError
from pydantic_settings import BaseSettings, SettingsConfigDict

CSV_COLUMNS = ("user_id", "email", "given_name", "family_name")
PAGE_SIZE = 100
# After a 429 the Auth0 client waits until the limit resets, then tries again, up to this often.
AUTH0_RETRIES = 5
# What a call to Auth0 or Permit raises. The models raise a ValidationError before a request that
# Permit would refuse, for example for a malformed email.
SYNC_ERRORS = (Auth0ApiError, httpx.HTTPError, PermitError, ValidationError)


class Settings(BaseSettings):
    """The settings, from the environment or from `.env`."""

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    permit_sdk_token: SecretStr = Field(min_length=1)
    auth0_domain: str = Field(min_length=1)
    auth0_mgmt_access_token: SecretStr = Field(min_length=1)
    permit_api_url: str = "https://api.permit.io"


def read_users(csv_file: Path) -> list[dict[str, str]]:
    """The export's rows, without the single quote Auth0 puts before each value.

    Raises:
        click.ClickException: When the file is not a CSV export with the columns in `CSV_COLUMNS`.
    """
    try:
        with csv_file.open(newline="", encoding="utf-8-sig") as file:
            reader = csv.DictReader(file, restval="")
            missing = [name for name in CSV_COLUMNS if name not in (reader.fieldnames or [])]
            if missing:
                msg = f"{csv_file} has no column {', '.join(missing)}"
                raise click.ClickException(msg)
            rows = [{name: row[name].strip() for name in CSV_COLUMNS} for row in reader]
    except (UnicodeDecodeError, csv.Error) as e:
        msg = f"{csv_file} is not a CSV file in UTF-8. Extract the .gz file first."
        raise click.ClickException(msg) from e
    # Auth0 writes 'auth0|123, so that a spreadsheet reads the value as text. A user_id never starts
    # with a quote itself, so it tells an export from a file without them, where a name such as
    # 't Hooft keeps its own quote.
    return [
        {name: value.removeprefix("'") for name, value in row.items()}
        if row["user_id"].startswith("'")
        else row
        for row in rows
    ]


def role_key(role: Role) -> str:
    """The Permit key for an Auth0 role: its name, with a `-` for what a key may not contain."""
    return re.sub(r"[^A-Za-z0-9_-]+", "-", role.name or "").strip("-") or str(role.id)


def auth0_roles(auth0: ManagementClient, user_id: str | None = None) -> Iterator[Role]:
    """Every role of the Auth0 tenant, or of one user."""
    if user_id is None:
        pager = auth0.roles.list(per_page=PAGE_SIZE, request_options={"max_retries": AUTH0_RETRIES})
    else:
        pager = auth0.users.roles.list(
            user_id, per_page=PAGE_SIZE, request_options={"max_retries": AUTH0_RETRIES}
        )
    for page in pager.iter_pages():
        roles = page.items or []
        # auth0-python has no type for `users.roles`, so ty can't tell that these are roles.
        yield from roles  # ty: ignore[unsound-yield]
        # Left alone, the pager asks for pages until one is empty: an extra request per user.
        if len(roles) < (page.response.limit or PAGE_SIZE):
            return


def permit_role_keys(permit: Permit) -> set[str]:
    """The keys of every role in the Permit environment."""
    keys: set[str] = set()
    page = 1
    while roles := permit.api.roles.list(page=page, per_page=PAGE_SIZE):
        keys.update(role.key for role in roles)
        page += 1
    return keys


def create_missing_roles(auth0: ManagementClient, permit: Permit, *, assume_yes: bool) -> int:
    """Create the Auth0 roles that Permit does not have, and return how many.

    Raises:
        click.ClickException: When two Auth0 roles would get the same Permit key, or when the
            person running the script does not want the roles created.
    """
    roles: dict[str, Role] = {}
    for role in auth0_roles(auth0):
        other = roles.setdefault(role_key(role), role)
        if other is not role:
            msg = (
                f"The Auth0 roles {other.name!r} and {role.name!r} would both get the Permit key "
                f"{role_key(role)!r}. Rename one of them in Auth0."
            )
            raise click.ClickException(msg)

    existing = permit_role_keys(permit)
    missing = {key: role for key, role in roles.items() if key not in existing}
    if not missing:
        return 0
    click.echo("Auth0 roles that are missing in Permit:")
    for key, role in missing.items():
        click.echo(f"  {role.name} (key: {key})")
    if not assume_yes and not click.confirm("Create them?"):
        msg = "Nothing was synced. Create the roles in Permit, then run the script again."
        raise click.ClickException(msg)
    for key, role in missing.items():
        permit.api.roles.create(
            RoleCreate(key=key, name=role.name or key, description=role.description or None)
        )
    return len(missing)


def check_tenant(permit: Permit, tenant: str) -> None:
    """Stop before the first write when the tenant is missing.

    Raises:
        click.ClickException: When Permit has no such tenant.
    """
    try:
        permit.api.tenants.get(tenant)
    except PermitNotFoundError as e:
        msg = f"The Permit tenant {tenant!r} does not exist. Create it, then run the script again."
        raise click.ClickException(msg) from e


def sync_user(auth0: ManagementClient, permit: Permit, user: dict[str, str], tenant: str) -> int:
    """Sync one user to Permit, assign their Auth0 roles, and return how many roles they have."""
    fields = {"email": "email", "first_name": "given_name", "last_name": "family_name"}
    # An empty value is left out: Permit then keeps what it has, and accepts a user with no email.
    known = {field: user[column] for field, column in fields.items() if user[column]}
    permit_user = UserCreate.model_validate({"key": user["user_id"], **known})
    # Read the roles before the first write, so a user Auth0 no longer has is not created.
    keys = [role_key(role) for role in auth0_roles(auth0, permit_user.key)]
    permit.api.users.sync(permit_user)
    for key in keys:
        permit.api.users.assign_role(
            RoleAssignmentCreate(user=permit_user.key, role=key, tenant=tenant)
        )
    return len(keys)


def describe(error: Exception) -> str:
    """An error in one line, without the request, its headers or the values it held."""
    if isinstance(error, Auth0ApiError):
        body = error.body if isinstance(error.body, dict) else {}
        return f"Auth0 answered {error.status_code}: {body.get('message', 'no message')}"
    if isinstance(error, ValidationError):
        return "; ".join(
            f"{'.'.join(map(str, e['loc']))}: {e['msg']}" for e in error.errors(include_input=False)
        )
    if isinstance(error, PermitError):
        return f"Permit: {' '.join(str(error).splitlines()[:2])}"
    return f"Auth0 did not answer ({type(error).__name__}: {error})"


def sync_users(
    auth0: ManagementClient, permit: Permit, users: list[dict[str, str]], tenant: str
) -> int:
    """Sync every user, go on after one that fails, and return how many failed.

    Raises:
        Auth0ApiError: When Auth0 refuses the token, which has expired or lacks a scope.
        PermitApiError: When Permit refuses the API key.
    """
    failed = 0
    for number, user in enumerate(users, start=1):
        label = f"[{number}/{len(users)}] {user['user_id'] or '(no user_id)'}"
        try:
            count = sync_user(auth0, permit, user, tenant)
        except SYNC_ERRORS as e:
            if getattr(e, "status_code", None) in (401, 403):
                raise
            failed += 1
            click.echo(f"{label}: FAILED, {describe(e)}", err=True)
        else:
            click.echo(f"{label}: synced, {count} role(s)")
    return failed


@click.command()
@click.option(
    "--csv_file",
    prompt="All users export CSV file path",
    type=click.Path(exists=True, dir_okay=False, path_type=Path),
    help=f"The Auth0 users export, with the columns {', '.join(CSV_COLUMNS)}.",
)
@click.option(
    "--tenant_key",
    prompt="Tenant key",
    default="default",
    show_default=True,
    help="The Permit tenant to assign the roles in. It must exist.",
)
@click.option("--yes", is_flag=True, help="Create the missing roles without asking.")
def main(csv_file: Path, tenant_key: str, *, yes: bool) -> None:
    """Import Auth0 users and their Auth0 roles into Permit."""
    try:
        settings = Settings()
    except ValidationError as e:
        names = ", ".join(str(error["loc"][0]).upper() for error in e.errors(include_input=False))
        msg = f"Set {names} in .env or in the environment (see .env.example)"
        raise click.ClickException(msg) from None

    users = read_users(csv_file)
    auth0 = ManagementClient(
        domain=settings.auth0_domain.removeprefix("https://").rstrip("/"),
        token=settings.auth0_mgmt_access_token.get_secret_value(),
        timeout=30,
    )
    with Permit(
        token=settings.permit_sdk_token.get_secret_value(),
        api_url=settings.permit_api_url,
        # Without it, the SDK waits up to 300 seconds for an answer.
        api_timeout=30,
    ) as permit:
        try:
            check_tenant(permit, tenant_key)
            created = create_missing_roles(auth0, permit, assume_yes=yes)
            failed = sync_users(auth0, permit, users, tenant_key)
        except SYNC_ERRORS as e:
            msg = f"Stopped. {describe(e)}"
            raise click.ClickException(msg) from e

    click.echo(f"Roles created: {created}. Users synced: {len(users) - failed}, failed: {failed}.")
    if failed:
        msg = "Some users were not synced. Fix the errors above and run the script again."
        raise click.ClickException(msg)


if __name__ == "__main__":
    main()
