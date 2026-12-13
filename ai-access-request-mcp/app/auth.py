"""Password hashing and the sign-in tokens."""

from datetime import UTC, datetime, timedelta

import bcrypt
import jwt

ALGORITHM = "HS256"


def hash_password(password: str) -> bytes:
    """A bcrypt hash of the password."""
    return bcrypt.hashpw(password.encode(), bcrypt.gensalt())


def verify_password(password: str, hashed: bytes) -> bool:
    """Whether the password matches the hash."""
    return bcrypt.checkpw(password.encode(), hashed)


def create_token(username: str, secret: str, minutes: int) -> str:
    """A signed token for the user that expires after `minutes`."""
    expires = datetime.now(UTC) + timedelta(minutes=minutes)
    return jwt.encode({"sub": username, "exp": expires}, secret, algorithm=ALGORITHM)


def read_token(token: str, secret: str) -> str | None:
    """The username in a valid, unexpired token, or None."""
    try:
        claims = jwt.decode(
            token, secret, algorithms=[ALGORITHM], options={"require": ["exp", "sub"]}
        )
    except jwt.InvalidTokenError:
        return None
    subject = claims["sub"]
    return subject if isinstance(subject, str) else None
