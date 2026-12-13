"""Sets the example up in your Permit environment. Run: `python -m app.setup`.

1. Applies the policy in `terraform/main.tf` with Terraform.
2. Writes the five users with their attributes.
3. Writes the 9 products (with `line` and `stage`) and the 8 documents.
4. Makes each product the `parent` of its documents.
5. Assigns the roles in `data/assignments.json`.
6. Removes every share (`full_reader` or `summary_reader` on a document) that is not in the seed.
   This is the reset: run setup again to undo the shares made in the app.
7. Waits until the PDP gives every user the level `api/e2e/expected_matrix.json` expects on every
   record.

Every step can run again: Terraform keeps its state and the Permit writes are upserts.
"""

import asyncio
import json
import logging
import os
import subprocess
import time
from collections.abc import Awaitable, Callable, Mapping
from pathlib import Path
from typing import Any

from permit import Permit
from permit.exceptions import PermitAlreadyExistsError

from app.access import SHARE_ROLES, TENANT, levels_for
from app.records import Catalog, Document, Product, load_catalog
from app.redaction import Level
from app.settings import PermitSettings, load_permit_settings

logger = logging.getLogger("app.setup")

API_DIR = Path(__file__).resolve().parents[1]
TERRAFORM_DIR = API_DIR.parent / "terraform"
EXPECTED_MATRIX = API_DIR / "e2e" / "expected_matrix.json"

Matrix = dict[str, dict[str, Level | None]]


def terraform_commands(state_path: Path) -> list[list[str]]:
    """The Terraform commands that apply `main.tf`, keeping the state at `state_path`."""
    chdir = f"-chdir={TERRAFORM_DIR}"
    return [
        [
            "terraform",
            chdir,
            "init",
            "-input=false",
            "-no-color",
            "-lockfile=readonly",
            "-reconfigure",
            f"-backend-config=path={state_path}",
        ],
        ["terraform", chdir, "apply", "-input=false", "-no-color", "-auto-approve"],
    ]


def terraform_env(settings: PermitSettings, base: Mapping[str, str]) -> dict[str, str]:
    """`base` plus the variables `main.tf` reads. The key goes in the environment, not argv."""
    return {
        **base,
        "TF_IN_AUTOMATION": "1",
        "TF_VAR_permit_api_key": settings.api_key.get_secret_value(),
        "TF_VAR_permit_api_url": settings.api_url,
    }


def apply_policy(
    settings: PermitSettings, state_path: Path, run: Callable[..., object] = subprocess.run
) -> None:
    """Runs `terraform init` and `terraform apply`. Raises if either fails."""
    env = terraform_env(settings, os.environ)
    for args in terraform_commands(state_path):
        run(args, check=True, env=env)


async def _ignore_existing(write: Awaitable[object]) -> None:
    try:
        await write
    except PermitAlreadyExistsError:
        return


async def _upsert_instance(permit: Permit, record: Product | Document) -> None:
    resource = "product" if isinstance(record, Product) else "document"
    attributes = {"line": record.line, "stage": record.stage} if isinstance(record, Product) else {}
    try:
        # Permit write: the record, so the policy editor and the audit log show it.
        await permit.api.resource_instances.create(
            {"resource": resource, "key": record.key, "tenant": TENANT, "attributes": attributes}
        )
    except PermitAlreadyExistsError:
        await permit.api.resource_instances.update(
            f"{resource}:{record.key}", {"attributes": attributes}
        )


async def seed(permit: Permit, catalog: Catalog) -> None:
    """Writes the users, records, parent relations and seed roles. Safe to run again."""
    for persona in catalog.personas.values():
        first_name, _, last_name = persona.name.partition(" ")
        # Permit write: the user and the attributes the product rules read.
        await permit.api.users.sync(
            {
                "key": persona.key,
                "first_name": first_name,
                "last_name": last_name,
                "attributes": persona.attributes,
            }
        )
    for record in [*catalog.products.values(), *catalog.documents.values()]:
        await _upsert_instance(permit, record)
    for document in catalog.documents.values():
        # Permit write: product:<key> is the parent of the document.
        await _ignore_existing(
            permit.api.relationship_tuples.create(
                {
                    "subject": f"product:{document.product}",
                    "relation": "parent",
                    "object": f"document:{document.key}",
                    "tenant": TENANT,
                }
            )
        )
    for assignment in catalog.assignments:
        # Permit write: a seed role on one product or document.
        await _ignore_existing(
            permit.api.role_assignments.assign(
                {
                    "user": assignment.user,
                    "role": assignment.role,
                    "resource_instance": assignment.resource,
                    "tenant": TENANT,
                }
            )
        )


async def remove_shares(permit: Permit, catalog: Catalog) -> list[str]:
    """Removes the share roles that are not in the seed. Returns them as `user role resource`."""
    seeded = {(a.user, a.role, a.resource) for a in catalog.assignments}
    removed: list[str] = []
    for role in SHARE_ROLES.values():
        # Permit read: every assignment of a share role (the demo has far fewer than 100).
        assignments = await permit.api.role_assignments.list(
            role_key=role, resource_key="document", tenant_key=TENANT, per_page=100
        )
        for assignment in assignments:
            # `resource_instance` reads `document:<key>`, as data/assignments.json writes it.
            instance = assignment.resource_instance or ""
            if (assignment.user, role, instance) in seeded:
                continue
            # Permit write: a share made in the app since the last setup.
            await permit.api.role_assignments.unassign(
                {
                    "user": assignment.user,
                    "role": role,
                    "resource_instance": instance,
                    "tenant": TENANT,
                }
            )
            removed.append(f"{assignment.user} {role} {instance}")
    return removed


def load_expected(path: Path = EXPECTED_MATRIX) -> dict[str, Any]:
    """Appendix B of the README: every user's level on every record, and the share changes."""
    return json.loads(path.read_text())


async def actual_matrix(permit: Permit, catalog: Catalog) -> Matrix:
    """Every persona's level on every record, as the PDP answers now."""
    records = [*catalog.products.values(), *catalog.documents.values()]
    return {user: await levels_for(permit, user, records) for user in catalog.personas}


def first_difference(expected: Matrix, actual: Matrix) -> str | None:
    """The first cell where `actual` differs from `expected`, described, or None."""
    for user, row in expected.items():
        for record, level in row.items():
            got = actual.get(user, {}).get(record)
            if got != level:
                return f"{user} on {record}: expected {level or 'no access'}, got {got or 'none'}"
    return None


async def wait_for_pdp(
    permit: Permit,
    catalog: Catalog,
    expected: Matrix,
    give_up_after: float = 90.0,
    interval: float = 2.0,
) -> None:
    """Asks the PDP until it gives every expected level, or raises after `give_up_after` s."""
    deadline = time.monotonic() + give_up_after
    while True:
        difference = first_difference(expected, await actual_matrix(permit, catalog))
        if difference is None:
            return
        if time.monotonic() >= deadline:
            raise TimeoutError(
                f"After {give_up_after:.0f}s the PDP still answers against the policy: "
                f"{difference}. Is the PDP connected to the same environment as PERMIT_API_KEY?"
            )
        await asyncio.sleep(interval)


def create_setup_permit(settings: PermitSettings) -> Permit:
    """A Permit client that writes to the Permit API directly (the seed waits for the PDP)."""
    return Permit(
        token=settings.api_key.get_secret_value(),
        pdp=settings.pdp_url,
        api_url=settings.api_url,
    )


async def run_setup(settings: PermitSettings, state_path: Path) -> None:
    """Runs every setup step against the environment of `settings.permit_api_key`."""
    catalog = load_catalog()
    logger.info("Applying terraform/main.tf")
    await asyncio.to_thread(apply_policy, settings, state_path)
    permit = create_setup_permit(settings)
    logger.info("Writing the users, records, relations and roles")
    await seed(permit, catalog)
    removed = await remove_shares(permit, catalog)
    if removed:
        logger.info("Removed the shares made since the last setup: %s", "; ".join(removed))
    logger.info("Waiting for the PDP to answer as the policy says")
    await wait_for_pdp(permit, catalog, load_expected()["seed"])
    records = len(catalog.products) + len(catalog.documents)
    logger.info("Setup done: %d users, %d records", len(catalog.personas), records)


def main() -> None:
    """Entry point of `python -m app.setup`."""
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    if os.environ.get("SKIP_PERMIT_SETUP") == "1":
        logger.warning("SKIP_PERMIT_SETUP=1: not writing to Permit (the e2e stand-in PDP)")
        return
    state_path = Path(
        os.environ.get("TERRAFORM_STATE_PATH", str(TERRAFORM_DIR / "terraform.tfstate"))
    ).resolve()
    try:
        asyncio.run(run_setup(load_permit_settings(), state_path))
    except Exception as error:
        logger.error("Setup failed: %s", error)
        raise SystemExit(1) from error


if __name__ == "__main__":
    main()
