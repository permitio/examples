"""The example end to end: sign-up and sign-in through Hasura's actions, then `/animals` on the app.

Everything runs in Docker Compose: Postgres, Hasura, the setup, the app, and the PDP (in CI the
stand-in in `e2e/permit_replay.py`). The demo users are the ones `setup_example.py` creates.
"""

import httpx

from e2e.conftest import Hasura
from setup_example import ADMIN, DEMO_PASSWORD, MEMBER

NEW_USER = "e2e-user@example.com"
NEW_PASSWORD = "e2e-Pass123"


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def test_the_admin_may_list_the_animals(hasura: Hasura, app: httpx.Client) -> None:
    token = hasura.token(ADMIN.email, DEMO_PASSWORD)

    response = app.get("/animals", headers=bearer(token))

    assert response.status_code == 200, response.text
    animals = response.json()
    assert {"email": ADMIN.email, "animal": ADMIN.animal} in animals
    assert {"email": MEMBER.email, "animal": MEMBER.animal} in animals


def test_a_member_may_not_list_the_animals(hasura: Hasura, app: httpx.Client) -> None:
    token = hasura.token(MEMBER.email, DEMO_PASSWORD)

    response = app.get("/animals", headers=bearer(token))

    assert response.status_code == 403, response.text
    assert response.json() == {"message": "Not allowed"}


def test_a_new_user_signs_up_as_a_member_and_may_not_list_the_animals(
    hasura: Hasura, app: httpx.Client
) -> None:
    signup = hasura.signup(NEW_USER, NEW_PASSWORD, "fox")
    assert "errors" not in signup, signup
    assert signup["data"]["signup"]["email"] == NEW_USER

    response = app.get("/animals", headers=bearer(hasura.token(NEW_USER, NEW_PASSWORD)))

    assert response.status_code == 403, response.text


def test_signing_up_twice_with_one_email_is_refused(hasura: Hasura) -> None:
    result = hasura.signup(MEMBER.email, "another-password", "dog")

    assert result["errors"][0]["message"] == "This email is already registered"


def test_a_wrong_password_gets_no_token(hasura: Hasura) -> None:
    result = hasura.login(ADMIN.email, "not-the-password")

    assert result["errors"][0]["message"] == "Invalid credentials"


def test_the_animals_need_a_token(app: httpx.Client) -> None:
    response = app.get("/animals")

    assert response.status_code == 401
    assert response.json() == {"message": "Missing bearer token."}
