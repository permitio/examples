"""Passwords, sign-in tokens, and the signed-in user of a request.

The app signs users in itself so that the example needs nothing but a Permit API key. A real app
would usually take the user from its identity provider's token instead.
"""

import hashlib
import hmac
import secrets
from datetime import UTC, datetime, timedelta
from typing import Annotated

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.config import Settings, get_settings
from app.database import SessionDep
from app.models import User

_SCRYPT_N = 2**14
_SCRYPT_R = 8
_SCRYPT_P = 1
_TOKEN_LIFETIME = timedelta(hours=12)
_TOKEN_ALGORITHM = "HS256"  # noqa: S105 - an algorithm name, not a secret

_bearer = HTTPBearer(auto_error=False)


def _scrypt(password: str, salt: bytes) -> bytes:
    return hashlib.scrypt(password.encode(), salt=salt, n=_SCRYPT_N, r=_SCRYPT_R, p=_SCRYPT_P)


def hash_password(password: str) -> str:
    """Returns `salt$hash`, both hex, of `password` with scrypt."""
    salt = secrets.token_bytes(16)
    return f"{salt.hex()}${_scrypt(password, salt).hex()}"


def verify_password(password: str, stored: str) -> bool:
    """Tells whether `password` matches a value from `hash_password`."""
    salt_hex, _, hash_hex = stored.partition("$")
    try:
        salt, expected = bytes.fromhex(salt_hex), bytes.fromhex(hash_hex)
    except ValueError:
        return False
    return hmac.compare_digest(_scrypt(password, salt), expected)


def create_token(email: str, secret: str, now: datetime | None = None) -> str:
    """Returns a signed token that names `email` as its subject, valid for 12 hours."""
    issued = now or datetime.now(UTC)
    claims = {"sub": email, "iat": issued, "exp": issued + _TOKEN_LIFETIME}
    return jwt.encode(claims, secret, algorithm=_TOKEN_ALGORITHM)


def _unauthorized(detail: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail=detail,
        headers={"WWW-Authenticate": "Bearer"},
    )


async def current_user(
    session: SessionDep,
    settings: Annotated[Settings, Depends(get_settings)],
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
) -> User:
    """The user whose token the request carries. Answers 401 without a valid token."""
    if credentials is None:
        raise _unauthorized("Sign in first: POST /auth/signin, then send the token as a Bearer")
    try:
        claims = jwt.decode(
            credentials.credentials,
            settings.token_secret.get_secret_value(),
            algorithms=[_TOKEN_ALGORITHM],
            options={"require": ["sub", "exp"]},
        )
    except jwt.InvalidTokenError as error:
        raise _unauthorized(f"Invalid token ({error}). Sign in again.") from error
    user = await session.get(User, claims["sub"])
    if user is None:
        raise _unauthorized("The token's user no longer exists. Sign up again.")
    return user


CurrentUser = Annotated[User, Depends(current_user)]
