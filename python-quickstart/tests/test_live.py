"""The Try-it walkthrough against a running stack: the app, a real PDP and Permit environment.

Skipped unless `LIVE_APP_URL` points at an app that setup has finished for, for example
`LIVE_APP_URL=http://localhost:8000 uv run pytest tests/test_live.py`. Each test makes its own
designs and comments, so the tests can run again on the same stack.
"""

import os
import uuid
from collections.abc import Iterator

import httpx
import pytest

LIVE_APP_URL = os.environ.get("LIVE_APP_URL", "")
PASSWORD = "permit-demo"
READER = "reader@example.com"
CREATOR = "creator@example.com"
MANAGER = "manager@example.com"

pytestmark = pytest.mark.skipif(not LIVE_APP_URL, reason="set LIVE_APP_URL to run against a stack")


@pytest.fixture(scope="module")
def http() -> Iterator[httpx.Client]:
    with httpx.Client(base_url=LIVE_APP_URL, timeout=30) as client:
        yield client


def sign_in(http: httpx.Client, email: str, password: str = PASSWORD) -> dict[str, str]:
    response = http.post("/auth/signin", json={"email": email, "password": password})
    assert response.status_code == 200, response.text
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


@pytest.fixture(scope="module")
def as_user(http: httpx.Client) -> dict[str, dict[str, str]]:
    return {email: sign_in(http, email) for email in (READER, CREATOR, MANAGER)}


def create_design(http: httpx.Client, headers: dict[str, str]) -> int:
    response = http.post(
        "/designs", headers=headers, json={"title": f"Live {uuid.uuid4().hex[:8]}"}
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def create_comment(http: httpx.Client, headers: dict[str, str], design_id: int) -> int:
    response = http.post(
        f"/designs/{design_id}/comments", headers=headers, json={"content": "Looks good"}
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def test_setup_seeded_the_demo_design_with_a_readers_comment(
    http: httpx.Client, as_user: dict[str, dict[str, str]]
) -> None:
    designs = http.get("/designs", headers=as_user[READER]).json()
    landing = next(design for design in designs if design["title"] == "Landing page")
    assert landing["creator_email"] == CREATOR
    comments = http.get(f"/designs/{landing['id']}/comments", headers=as_user[READER]).json()
    assert READER in {comment["author_email"] for comment in comments}


def test_requests_without_a_valid_token_get_401(http: httpx.Client) -> None:
    assert http.get("/designs").status_code == 401
    assert http.get("/designs", headers={"Authorization": "Bearer nope"}).status_code == 401
    wrong = http.post("/auth/signin", json={"email": READER, "password": "wrong-password"})
    assert wrong.status_code == 401


@pytest.mark.parametrize("email", [READER, CREATOR, MANAGER])
def test_every_role_reads_and_comments(
    http: httpx.Client, as_user: dict[str, dict[str, str]], email: str
) -> None:
    design_id = create_design(http, as_user[MANAGER])
    headers = as_user[email]
    assert http.get("/designs", headers=headers).status_code == 200
    assert http.get(f"/designs/{design_id}", headers=headers).status_code == 200
    assert http.get(f"/designs/{design_id}/comments", headers=headers).status_code == 200
    create_comment(http, headers, design_id)


def test_rbac_a_reader_may_not_create_change_or_delete_designs(
    http: httpx.Client, as_user: dict[str, dict[str, str]]
) -> None:
    reader = as_user[READER]
    denied = http.post("/designs", headers=reader, json={"title": "Nope"})
    assert denied.status_code == 403
    assert denied.json()["detail"] == f"Permit denied {READER} the action 'create' on this design"
    design_id = create_design(http, as_user[CREATOR])
    assert (
        http.patch(f"/designs/{design_id}", headers=reader, json={"title": "x"}).status_code == 403
    )
    assert http.delete(f"/designs/{design_id}", headers=reader).status_code == 403


def test_abac_a_creator_changes_only_their_own_designs(
    http: httpx.Client, as_user: dict[str, dict[str, str]]
) -> None:
    creator = as_user[CREATOR]
    own = create_design(http, creator)
    renamed = http.patch(f"/designs/{own}", headers=creator, json={"title": "Renamed"})
    assert renamed.status_code == 200
    assert renamed.json()["title"] == "Renamed"

    managers = create_design(http, as_user[MANAGER])
    assert (
        http.patch(f"/designs/{managers}", headers=creator, json={"title": "x"}).status_code == 403
    )
    assert http.delete(f"/designs/{managers}", headers=creator).status_code == 403

    assert http.delete(f"/designs/{own}", headers=creator).status_code == 204
    assert http.get(f"/designs/{own}", headers=creator).status_code == 404


def test_abac_anyone_changes_only_their_own_comments(
    http: httpx.Client, as_user: dict[str, dict[str, str]]
) -> None:
    reader, creator = as_user[READER], as_user[CREATOR]
    design_id = create_design(http, as_user[MANAGER])
    readers = create_comment(http, reader, design_id)
    creators = create_comment(http, creator, design_id)

    edited = http.patch(f"/comments/{readers}", headers=reader, json={"content": "Edited"})
    assert edited.status_code == 200
    assert (
        http.patch(f"/comments/{creators}", headers=reader, json={"content": "x"}).status_code
        == 403
    )
    assert http.delete(f"/comments/{creators}", headers=reader).status_code == 403
    assert http.delete(f"/comments/{readers}", headers=reader).status_code == 204


def test_rebac_a_design_owner_deletes_any_comment_on_it_but_may_not_edit_it(
    http: httpx.Client, as_user: dict[str, dict[str, str]]
) -> None:
    reader, creator = as_user[READER], as_user[CREATOR]
    own = create_design(http, creator)
    on_own = create_comment(http, reader, own)
    on_other = create_comment(http, reader, create_design(http, as_user[MANAGER]))

    assert (
        http.patch(f"/comments/{on_own}", headers=creator, json={"content": "x"}).status_code == 403
    )
    assert http.delete(f"/comments/{on_other}", headers=creator).status_code == 403
    assert http.delete(f"/comments/{on_own}", headers=creator).status_code == 204


def test_rbac_a_manager_changes_anything(
    http: httpx.Client, as_user: dict[str, dict[str, str]]
) -> None:
    manager = as_user[MANAGER]
    design_id = create_design(http, as_user[CREATOR])
    comment_id = create_comment(http, as_user[READER], design_id)

    assert (
        http.patch(f"/designs/{design_id}", headers=manager, json={"title": "M"}).status_code == 200
    )
    edited = http.patch(f"/comments/{comment_id}", headers=manager, json={"content": "M"})
    assert edited.status_code == 200
    assert http.delete(f"/comments/{comment_id}", headers=manager).status_code == 204
    assert http.delete(f"/designs/{design_id}", headers=manager).status_code == 204


def test_sign_up_creates_the_user_in_permit_with_the_chosen_role(http: httpx.Client) -> None:
    email = f"live-{uuid.uuid4().hex[:8]}@example.com"
    body = {"email": email, "name": "Live", "password": PASSWORD, "role": "creator"}
    created = http.post("/auth/signup", json=body)
    assert created.status_code == 201, created.text
    assert http.post("/auth/signup", json=body).status_code == 409

    headers = sign_in(http, email)
    design_id = create_design(http, headers)
    assert http.delete(f"/designs/{design_id}", headers=headers).status_code == 204
