from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import jwt
import pytest
from argon2 import PasswordHasher
from flask.testing import FlaskClient
from permit import PermitConnectionError
from werkzeug.test import TestResponse

from app import SIGNUP_ROLE, generate_token
from hasura import HasuraError, StoredUser
from tests.conftest import JWT_SECRET, FakeHasura, FakePermit, api_error


def action(**arguments: Any) -> dict[str, Any]:
    """A body in the shape Hasura sends to an action handler."""
    return {"action": {"name": "test"}, "input": arguments, "session_variables": {}}


def body(response: TestResponse) -> dict[str, Any]:
    """The response's JSON object."""
    data = response.get_json()
    assert isinstance(data, dict), data
    return data


def bearer(user: StoredUser, secret: str = JWT_SECRET, now: datetime | None = None) -> dict:
    return {"Authorization": f"Bearer {generate_token(user, secret, now)}"}


# /signup


def test_signup_stores_a_hashed_password_and_syncs_the_user_to_permit_with_the_member_role(
    client: FlaskClient, permit: FakePermit, hasura: FakeHasura
) -> None:
    response = client.post("/signup", json=action(email="a@example.com", password="Pass123"))

    assert response.status_code == 200
    assert response.json == {"id": 1, "email": "a@example.com", "animal": None}
    stored = hasura.users[1]
    assert stored["password"] != "Pass123"
    assert PasswordHasher().verify(stored["password"], "Pass123")
    assert permit.calls_named("users.sync") == [
        (
            {
                "key": "a@example.com",
                "email": "a@example.com",
                "role_assignments": [{"role": SIGNUP_ROLE, "tenant": "default"}],
            },
        )
    ]


def test_signup_keeps_the_animal_and_never_returns_the_password_hash(
    client: FlaskClient,
) -> None:
    response = client.post(
        "/signup", json=action(email="a@example.com", password="Pass123", animal="fox")
    )

    assert response.json == {"id": 1, "email": "a@example.com", "animal": "fox"}


def test_signup_with_a_taken_email_answers_400_without_the_database_details_and_skips_permit(
    client: FlaskClient, permit: FakePermit, add_user: Callable[..., StoredUser]
) -> None:
    add_user("a@example.com")

    response = client.post("/signup", json=action(email="a@example.com", password="Pass123"))

    assert response.status_code == 400
    assert response.json == {"message": "This email is already registered"}
    assert permit.calls == []


@pytest.mark.parametrize(
    ("method", "path", "payload"),
    [
        ("post", "/signup", action(email="a@example.com", password="Pass123")),
        ("post", "/login", action(email="a@example.com", password="Pass123")),
        ("get", "/animals", None),
    ],
)
def test_other_hasura_errors_answer_502_and_are_only_logged(
    client: FlaskClient,
    hasura: FakeHasura,
    caplog: pytest.LogCaptureFixture,
    method: str,
    path: str,
    payload: dict | None,
) -> None:
    hasura.error = HasuraError('field "user" not found in type: "query_root"', "validation-failed")
    headers = bearer({"id": 1, "email": "a@example.com", "password": "x", "animal": None})

    response = getattr(client, method)(path, json=payload, headers=headers)

    assert response.status_code == 502
    assert response.json == {"message": "Hasura refused the request"}
    assert "query_root" in caplog.text


def test_signup_removes_the_user_again_when_permit_refuses_it(
    client: FlaskClient, permit: FakePermit, hasura: FakeHasura
) -> None:
    permit.errors["users.sync"] = api_error(500)

    response = client.post("/signup", json=action(email="a@example.com", password="Pass123"))

    assert response.status_code == 502
    assert hasura.users == {}


def test_signup_removes_the_user_again_when_the_email_cannot_be_a_permit_key(
    client: FlaskClient, permit: FakePermit, hasura: FakeHasura
) -> None:
    permit.errors["users.sync"] = ValueError("user['key'] must not contain '/'")

    response = client.post("/signup", json=action(email="a/b@example.com", password="Pass123"))

    assert response.status_code == 400
    assert response.json == {"message": "This email can't be used as a Permit user key"}
    assert hasura.users == {}


def test_signup_removes_the_user_again_when_the_pdp_is_unreachable(
    client: FlaskClient, permit: FakePermit, hasura: FakeHasura
) -> None:
    permit.errors["users.sync"] = PermitConnectionError("connection refused")

    response = client.post("/signup", json=action(email="a@example.com", password="Pass123"))

    assert response.status_code == 502
    assert hasura.users == {}


@pytest.mark.parametrize(
    "payload",
    [
        action(email="a@example.com"),
        action(password="Pass123"),
        action(email="a@example.com", password=""),
        action(email="not-an-email", password="Pass123"),
        {"input": None},
        {},
    ],
)
def test_signup_with_missing_arguments_answers_400(
    client: FlaskClient, permit: FakePermit, hasura: FakeHasura, payload: dict
) -> None:
    response = client.post("/signup", json=payload)

    assert response.status_code == 400
    assert body(response)["message"].startswith("Invalid ")
    assert hasura.users == {}
    assert permit.calls == []


def test_signup_answers_502_when_hasura_is_unreachable(
    client: FlaskClient, hasura: FakeHasura
) -> None:
    hasura.error = httpx.ConnectError("connection refused")

    response = client.post("/signup", json=action(email="a@example.com", password="Pass123"))

    assert response.status_code == 502
    assert response.json == {"message": "Hasura is unavailable"}


# /login


def test_login_returns_a_token_with_hasuras_claims_and_the_email(
    client: FlaskClient, add_user: Callable[..., StoredUser]
) -> None:
    add_user("a@example.com", "Pass123")

    response = client.post("/login", json=action(email="a@example.com", password="Pass123"))

    assert response.status_code == 200
    claims = jwt.decode(body(response)["token"], JWT_SECRET, algorithms=["HS256"])
    assert claims["email"] == "a@example.com"
    assert claims["https://hasura.io/jwt/claims"] == {
        "x-hasura-allowed-roles": ["user"],
        "x-hasura-default-role": "user",
        "x-hasura-user-id": "1",
    }
    assert claims["exp"] - claims["iat"] == 3600


@pytest.mark.parametrize(
    ("email", "password"),
    [
        ("a@example.com", "wrong"),
        ("nobody@example.com", "Pass123"),
        ("nobody@example.com", "no user has this password"),
    ],
)
def test_login_with_a_wrong_password_or_an_unknown_email_answers_401(
    client: FlaskClient, add_user: Callable[..., StoredUser], email: str, password: str
) -> None:
    add_user("a@example.com", "Pass123")

    response = client.post("/login", json=action(email=email, password=password))

    assert response.status_code == 401
    assert response.json == {"message": "Invalid credentials"}


def test_login_with_a_stored_value_that_is_not_an_argon2_hash_answers_401(
    client: FlaskClient, hasura: FakeHasura
) -> None:
    hasura.create_user("a@example.com", "plain-text", None)

    response = client.post("/login", json=action(email="a@example.com", password="plain-text"))

    assert response.status_code == 401


def test_login_rehashes_a_password_hashed_with_old_parameters(
    client: FlaskClient, hasura: FakeHasura
) -> None:
    old_hash = PasswordHasher(time_cost=1, memory_cost=8192).hash("Pass123")
    user = hasura.create_user("a@example.com", old_hash, None)

    response = client.post("/login", json=action(email="a@example.com", password="Pass123"))

    assert response.status_code == 200
    new_hash = hasura.users[user["id"]]["password"]
    assert new_hash != old_hash
    assert not PasswordHasher().check_needs_rehash(new_hash)


# /animals


def test_animals_lists_every_users_animal_when_permit_allows(
    client: FlaskClient, permit: FakePermit, add_user: Callable[..., StoredUser]
) -> None:
    user = add_user("b@example.com", animal="owl")
    add_user("a@example.com", animal="fox")

    response = client.get("/animals", headers=bearer(user))

    assert response.status_code == 200
    assert response.json == [
        {"email": "a@example.com", "animal": "fox"},
        {"email": "b@example.com", "animal": "owl"},
    ]
    assert permit.checks == [("b@example.com", "list", "animals")]


def test_animals_answers_403_when_permit_denies(
    client: FlaskClient, permit: FakePermit, add_user: Callable[..., StoredUser]
) -> None:
    permit.decide = lambda _user, _action, _resource: False
    user = add_user("a@example.com")

    response = client.get("/animals", headers=bearer(user))

    assert response.status_code == 403
    assert response.json == {"message": "Not allowed"}


def test_animals_answers_503_when_the_pdp_does_not_answer(
    client: FlaskClient, permit: FakePermit, add_user: Callable[..., StoredUser]
) -> None:
    permit.check_error = PermitConnectionError("refused")
    user = add_user("a@example.com")

    response = client.get("/animals", headers=bearer(user))

    assert response.status_code == 503


def test_animals_answers_502_when_hasura_is_unreachable(
    client: FlaskClient, hasura: FakeHasura, add_user: Callable[..., StoredUser]
) -> None:
    user = add_user("a@example.com")
    hasura.error = httpx.ConnectError("connection refused")

    response = client.get("/animals", headers=bearer(user))

    assert response.status_code == 502


def _user() -> StoredUser:
    return {"id": 1, "email": "a@example.com", "password": "x", "animal": None}


def _bearer_without_email() -> dict[str, str]:
    expires = datetime.now(UTC) + timedelta(hours=1)
    token = jwt.encode({"sub": "1", "exp": expires}, JWT_SECRET, algorithm="HS256")
    return {"Authorization": f"Bearer {token}"}


@pytest.mark.parametrize(
    ("headers", "message"),
    [
        ({}, "Missing bearer token."),
        ({"Authorization": "Bearer"}, "Bearer token malformed."),
        ({"Authorization": "Basic abc"}, "Bearer token malformed."),
        ({"Authorization": "Bearer not-a-jwt"}, "Invalid token"),
        (bearer(_user(), secret="another-secret-that-is-also-long-enough"), "Invalid token"),
        (bearer(_user(), now=datetime.now(UTC) - timedelta(hours=2)), "Invalid token"),
        (_bearer_without_email(), "Invalid token"),
    ],
)
def test_animals_without_a_valid_token_answers_401_and_never_asks_permit(
    client: FlaskClient, permit: FakePermit, headers: dict, message: str
) -> None:
    response = client.get("/animals", headers=headers)

    assert response.status_code == 401
    assert response.json == {"message": message}
    assert permit.checks == []
