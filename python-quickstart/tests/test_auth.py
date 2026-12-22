from datetime import UTC, datetime, timedelta

import jwt
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import User
from app.security import create_token, hash_password, verify_password
from tests.conftest import TOKEN_SECRET, FakePermit, api_error

SIGN_UP = {
    "email": "new@example.com",
    "name": "New User",
    "password": "long-enough",
    "role": "creator",
}


async def test_sign_up_creates_the_user_here_and_in_permit_with_the_role(
    client: AsyncClient, permit: FakePermit, session: AsyncSession
) -> None:
    response = await client.post("/auth/signup", json=SIGN_UP)

    assert response.status_code == 201
    assert response.json() == {"email": "new@example.com", "name": "New User", "role": "creator"}
    assert permit.payloads("users.sync") == [
        {"key": "new@example.com", "email": "new@example.com", "first_name": "New User"}
    ]
    assert permit.payloads("users.assign_role") == [
        {"user": "new@example.com", "role": "creator", "tenant": "default"}
    ]
    user = await session.get(User, "new@example.com")
    assert user is not None
    assert verify_password("long-enough", user.password_hash)


async def test_sign_up_refuses_an_email_that_signed_up_before(
    client: AsyncClient, permit: FakePermit
) -> None:
    assert (await client.post("/auth/signup", json=SIGN_UP)).status_code == 201
    permit.calls.clear()

    response = await client.post("/auth/signup", json=SIGN_UP)

    assert response.status_code == 409
    assert permit.calls == []


async def test_sign_up_rejects_an_unknown_role_and_a_short_password(
    client: AsyncClient, permit: FakePermit
) -> None:
    bad_role = await client.post("/auth/signup", json={**SIGN_UP, "role": "admin"})
    short_password = await client.post("/auth/signup", json={**SIGN_UP, "password": "short"})

    assert bad_role.status_code == 422
    assert short_password.status_code == 422
    assert permit.calls == []


async def test_sign_up_saves_nothing_when_permit_refuses_the_role(
    client: AsyncClient, permit: FakePermit, session: AsyncSession
) -> None:
    permit.errors["users.assign_role"] = api_error(422)

    response = await client.post("/auth/signup", json=SIGN_UP)

    assert response.status_code == 502
    assert await session.get(User, "new@example.com") is None


async def test_sign_up_saves_nothing_when_the_email_cannot_be_a_permit_key(
    client: AsyncClient, permit: FakePermit, session: AsyncSession
) -> None:
    permit.errors["users.sync"] = ValueError("user['key'] must not contain '/'")

    response = await client.post("/auth/signup", json={**SIGN_UP, "email": "a/b@example.com"})

    assert response.status_code == 422
    assert response.json() == {"detail": "a/b@example.com can't be used as a Permit user key"}
    assert await session.get(User, "a/b@example.com") is None


async def test_sign_in_returns_a_token_for_the_user(
    client: AsyncClient, session: AsyncSession
) -> None:
    session.add(User(email="a@example.com", name="A", password_hash=hash_password("secret-pass")))
    await session.commit()

    response = await client.post(
        "/auth/signin", json={"email": "a@example.com", "password": "secret-pass"}
    )

    assert response.status_code == 200
    body = response.json()
    assert body["token_type"] == "bearer"
    claims = jwt.decode(body["access_token"], TOKEN_SECRET, algorithms=["HS256"])
    assert claims["sub"] == "a@example.com"


async def test_sign_in_refuses_a_wrong_password_and_an_unknown_user(
    client: AsyncClient, session: AsyncSession
) -> None:
    session.add(User(email="a@example.com", name="A", password_hash=hash_password("secret-pass")))
    await session.commit()

    wrong = await client.post("/auth/signin", json={"email": "a@example.com", "password": "nope"})
    unknown = await client.post(
        "/auth/signin", json={"email": "b@example.com", "password": "secret-pass"}
    )

    assert wrong.status_code == 401
    assert unknown.status_code == 401


async def test_protected_routes_need_a_valid_token(client: AsyncClient, permit: FakePermit) -> None:
    expired = create_token(
        "a@example.com", TOKEN_SECRET, now=datetime.now(UTC) - timedelta(hours=13)
    )
    forged = create_token("a@example.com", "another-secret-that-is-long-enough")
    unknown_user = create_token("ghost@example.com", TOKEN_SECRET)

    responses = [
        await client.get("/designs"),
        await client.get("/designs", headers={"Authorization": "Bearer not-a-token"}),
        await client.get("/designs", headers={"Authorization": f"Bearer {expired}"}),
        await client.get("/designs", headers={"Authorization": f"Bearer {forged}"}),
        await client.get("/designs", headers={"Authorization": f"Bearer {unknown_user}"}),
    ]

    assert [response.status_code for response in responses] == [401] * 5
    assert permit.checks == []


def test_verify_password_rejects_a_malformed_hash() -> None:
    assert not verify_password("anything", "not-hex$also-not-hex")
    assert not verify_password("anything", "")
