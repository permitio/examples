"""Checks the real PDP against the expected matrix, and records what the stand-in PDP replays.

Run it inside the Compose network, after `docker compose up` and with the seed in place:

    docker compose --profile tools run --rm record-fixture           # check, then write the fixture
    docker compose --profile tools run --rm record-fixture --check   # check only

It asserts, against the real PDP and the running API:

1. every persona's level on every record, at the seed and in each share state, is the one in
   `expected_matrix.json` (Appendix B of the README), and the share permission too;
2. the share scenario through the API: Odalys shares the design brief with Sefa at summary, then
   at full, then revokes it; Ines shares her wind test report with Callum, then revokes it; a
   persona without `share` gets 403, one who cannot see the document 404;
3. the reset: setup's share cleanup brings the PDP back to the seed.

Without `--check` it then writes `pdp_fixture.json`: for each share state, the PDP's decision on
every persona, action and record, its `/user-permissions` answer for each persona's documents,
and the direct role assignments. A fixture is written only when every check passed.
"""

import argparse
import asyncio
import json
import os
import sys
import time
from pathlib import Path
from typing import Any

import aiohttp
from permit import Permit

from app.access import TENANT, create_permit, highest, resource_of
from app.records import Catalog, load_catalog
from app.redaction import LEVELS
from app.settings import load_permit_settings
from app.setup import create_setup_permit, load_expected, remove_shares

E2E_DIR = Path(__file__).resolve().parent
FIXTURE = E2E_DIR / "pdp_fixture.json"

BRIEF = "document:humblerook-design-brief"
WIND_TEST = "document:driftlark-wind-test"

# Each state is the seed plus these share roles. The stand-in PDP finds the state after a write
# by the share roles it then holds. `brief_shared_summary_and_full` is the moment between the two
# writes of a level change (the new role is assigned before the old one is removed).
STATES: dict[str, list[tuple[str, str, str]]] = {
    "seed": [],
    "brief_shared_summary": [("sefa", "summary_reader", BRIEF)],
    "brief_shared_full": [("sefa", "full_reader", BRIEF)],
    "brief_shared_summary_and_full": [
        ("sefa", "summary_reader", BRIEF),
        ("sefa", "full_reader", BRIEF),
    ],
    "wind_test_shared_summary": [("callum", "summary_reader", WIND_TEST)],
}
EXPECTED_CHANGE = {
    "brief_shared_summary": "brief_shared_summary",
    "brief_shared_full": "brief_shared_full",
    "brief_shared_summary_and_full": "brief_shared_full",
    "wind_test_shared_summary": "wind_test_shared_summary",
}

Decisions = dict[str, dict[str, dict[str, bool]]]


class CheckFailedError(AssertionError):
    """The real PDP or the API answered something the expected matrix does not allow."""


def expected_levels(state: str) -> dict[str, dict[str, str | None]]:
    """Every persona's expected level on every record in `state`."""
    expected = load_expected()
    levels = {user: dict(row) for user, row in expected["seed"].items()}
    change = EXPECTED_CHANGE.get(state)
    if change:
        for user, row in expected["changes"][change].items():
            levels[user].update(row)
    return levels


def actions_of(resource_type: str) -> list[str]:
    """The actions recorded for a resource type."""
    views = [f"view_{level}" for level in LEVELS]
    return [*views, "share"] if resource_type == "document" else views


async def record_decisions(permit: Permit, catalog: Catalog) -> Decisions:
    """The PDP's decision on every persona, action and record, asked as the API asks."""
    records = [*catalog.products.values(), *catalog.documents.values()]
    decisions: Decisions = {}
    for user in catalog.personas:
        queries = [
            (record, action)
            for record in records
            for action in actions_of(resource_of(record)["type"])
        ]
        answers = await permit.bulk_check(
            [{"user": user, "action": a, "resource": resource_of(r)} for r, a in queries]
        )
        row: dict[str, dict[str, bool]] = {}
        for (record, action), allowed in zip(queries, answers, strict=True):
            row.setdefault(f"{resource_of(record)['type']}:{record.key}", {})[action] = allowed
        decisions[user] = row
    return decisions


def check_decisions(state: str, decisions: Decisions) -> None:
    """Raises unless the decisions give every expected level and share permission."""
    expected = expected_levels(state)
    can_share = load_expected()["can_share"]
    for user, row in decisions.items():
        for resource, answers in row.items():
            key = resource.partition(":")[2]
            level = highest(lv for lv in LEVELS if answers[f"view_{lv}"])
            if level != expected[user][key]:
                raise CheckFailedError(
                    f"[{state}] {user} on {key}: expected {expected[user][key]}, PDP gives {level}"
                )
            if "share" in answers and answers["share"] != (key in can_share[user]):
                raise CheckFailedError(
                    f"[{state}] {user} share on {key}: PDP gives the wrong answer"
                )


async def wait_for_state(permit: Permit, catalog: Catalog, state: str) -> Decisions:
    """Records the decisions until they match `state`, or raises after 60 seconds."""
    deadline = time.monotonic() + 60
    while True:
        decisions = await record_decisions(permit, catalog)
        try:
            check_decisions(state, decisions)
        except CheckFailedError:
            if time.monotonic() > deadline:
                raise
            await asyncio.sleep(1)
            continue
        return decisions


async def pdp_post(
    session: aiohttp.ClientSession, pdp: str, path: str, body: dict[str, object]
) -> dict[str, Any]:
    """A raw POST to the PDP, so the fixture holds the PDP's own answer."""
    async with session.post(f"{pdp}{path}", json=body) as response:
        response.raise_for_status()
        return await response.json()


async def record_state(
    permit: Permit, session: aiohttp.ClientSession, pdp: str, catalog: Catalog, state: str
) -> dict[str, Any]:
    """Everything the stand-in PDP answers in one state."""
    decisions = await wait_for_state(permit, catalog, state)
    user_permissions = {
        user: await pdp_post(
            session,
            pdp,
            "/user-permissions",
            {
                "user": {"key": user},
                "tenants": None,
                "resources": None,
                "resource_types": ["document"],
            },
        )
        for user in catalog.personas
    }
    assignments = await permit.api.role_assignments.list(resource_key="document", tenant_key=TENANT)
    shares = sorted(
        (a.user, a.role, a.resource_instance or "")
        for a in assignments
        if a.role in ("full_reader", "summary_reader")
    )
    return {
        "shares": [list(share) for share in shares],
        "decisions": decisions,
        "user_permissions": user_permissions,
        "role_assignments": sorted(
            (
                {"user": a.user, "role": a.role, "resource_instance": a.resource_instance}
                for a in assignments
            ),
            key=lambda a: (a["resource_instance"] or "", a["user"], a["role"]),
        ),
    }


async def set_shares(permit: Permit, add: list[tuple[str, str, str]], *, remove: bool) -> None:
    """Assigns, or removes, share roles through the PDP."""
    for user, role, resource in add:
        body = {"user": user, "role": role, "resource_instance": resource, "tenant": TENANT}
        if remove:
            await permit.api.role_assignments.unassign(body)
        else:
            await permit.api.role_assignments.assign(body)


async def api_call(
    session: aiohttp.ClientSession,
    api: str,
    method: str,
    path: str,
    user: str,
    body: dict[str, str] | None = None,
) -> tuple[int, Any]:
    """A call to the running API as `user`."""
    async with session.request(
        method, f"{api}{path}", json=body, headers={"X-Demo-User": user}
    ) as response:
        return response.status, await response.json()


async def check_api(session: aiohttp.ClientSession, api: str) -> None:
    """The share scenario through the API, as the README's tour runs it."""

    async def level(user: str, document: str) -> str | None:
        status, body = await api_call(session, api, "GET", f"/api/documents/{document}", user)
        return body["document"]["level"] if status == 200 else None

    async def expect(condition: bool, message: str) -> None:
        if not condition:
            raise CheckFailedError(f"[api] {message}")

    brief = "humblerook-design-brief"
    status, _ = await api_call(session, api, "GET", f"/api/documents/{brief}/shares", "sefa")
    await expect(status == 403, f"sefa lists the brief's shares: {status}, expected 403")
    status, _ = await api_call(session, api, "GET", f"/api/documents/{brief}/shares", "ines")
    await expect(status == 404, f"ines lists the brief's shares: {status}, expected 404")
    path = f"/api/documents/{brief}/shares/sefa"
    for share_level, seen in (("summary", "masked"), ("full", "full")):
        status, shares = await api_call(session, api, "PUT", path, "odalys", {"level": share_level})
        await expect(status == 200, f"odalys shares at {share_level}: {status}")
        await expect(
            shares == [{"user": "sefa", "name": "Sefa Matagi", "level": share_level}],
            f"shares after {share_level}: {shares}",
        )
        await expect(await level("sefa", brief) == seen, f"sefa after {share_level} share")
    status, shares = await api_call(session, api, "DELETE", path, "odalys")
    await expect(status == 200 and shares == [], f"odalys revokes: {status} {shares}")
    await expect(await level("sefa", brief) == "name", "sefa after revoke")
    wind = "driftlark-wind-test"
    path = f"/api/documents/{wind}/shares/callum"
    status, _ = await api_call(session, api, "PUT", path, "ines", {"level": "summary"})
    await expect(status == 200, f"ines shares her report: {status}")
    await expect(await level("callum", wind) == "masked", "callum after ines's share")
    status, _ = await api_call(session, api, "DELETE", path, "ines")
    await expect(await level("callum", wind) is None, "callum after ines revokes")


async def run(*, write: bool) -> None:
    """Checks every state and the API, then writes the fixture if `write`."""
    settings = load_permit_settings()
    api = os.environ.get("API_URL", "http://api:8000")
    catalog = load_catalog()
    permit = create_permit(settings)
    states: dict[str, Any] = {}
    headers = {"Authorization": f"Bearer {settings.api_key.get_secret_value()}"}
    async with aiohttp.ClientSession(headers=headers) as session:
        await wait_for_state(permit, catalog, "seed")
        for state, shares in STATES.items():
            await set_shares(permit, shares, remove=False)
            states[state] = await record_state(permit, session, settings.pdp_url, catalog, state)
            await set_shares(permit, shares, remove=True)
            print(f"{state}: matches the expected matrix")
        await wait_for_state(permit, catalog, "seed")
    async with aiohttp.ClientSession() as session:
        await check_api(session, api)
    print("API share scenario: as expected")
    await set_shares(permit, STATES["brief_shared_full"], remove=False)
    removed = await remove_shares(create_setup_permit(settings), catalog)
    await wait_for_state(permit, catalog, "seed")
    print(f"reset: removed {removed}, back at the seed")
    if write:
        FIXTURE.write_text(json.dumps({"states": states}, indent=1, sort_keys=True) + "\n")
        print(f"wrote {FIXTURE}")


def main() -> None:
    """Entry point: `python -m e2e.record_fixture [--check]`."""
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--check", action="store_true", help="check only; leave the fixture")
    args = parser.parse_args()
    try:
        asyncio.run(run(write=not args.check))
    except CheckFailedError as error:
        print(f"FAILED: {error}", file=sys.stderr)
        raise SystemExit(1) from error


if __name__ == "__main__":
    main()
