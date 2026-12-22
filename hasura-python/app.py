"""The Flask service: Hasura's `signup` and `login` actions, and `/animals`, which asks Permit.

Hasura calls `/signup` and `/login` as action handlers, with the mutation's arguments under
`input`. Clients call `/animals` directly, with the token `login` returned.
"""

import logging
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from flask import Flask, Response, jsonify, request
from permit import PermitApiError, PermitConnectionError
from permit.sync import Permit
from pydantic import BaseModel, EmailStr, Field, ValidationError

from config import Settings
from hasura import HasuraClient, HasuraError, StoredUser

logger = logging.getLogger("app")

TENANT = "default"
# The role sign-up gives new users. The policy doesn't let it list animals until you grant it.
SIGNUP_ROLE = "member"
TOKEN_LIFETIME = timedelta(hours=1)
PDP_TIMEOUT_SECONDS = 5

Password = PasswordHasher()
# Verified against when the email is unknown, so that answer takes as long as a wrong password.
UNKNOWN_USER_HASH = Password.hash("no user has this password")


class SignupArgs(BaseModel):
    """The `signup` action's arguments."""

    email: EmailStr
    password: str = Field(min_length=1)
    animal: str | None = None


class LoginArgs(BaseModel):
    """The `login` action's arguments."""

    email: str = Field(min_length=3)
    password: str = Field(min_length=1)


def create_permit(settings: Settings) -> Permit:
    """Returns a blocking Permit client that checks against the PDP and writes to the API."""
    return Permit(
        token=settings.permit_api_key.get_secret_value(),
        pdp=settings.permit_pdp_url,
        api_url=settings.permit_api_url,
        pdp_timeout=PDP_TIMEOUT_SECONDS,
        api_timeout=10,
        # Writes go through the PDP, which answers once it has them, so a user who signs up and
        # signs in straight away is already known to the PDP.
        proxy_facts_via_pdp=True,
        facts_sync_timeout=10,
    )


def generate_token(user: StoredUser, secret: str, now: datetime | None = None) -> str:
    """Returns a JWT with Hasura's claims and the user's email, which Permit uses as the key."""
    issued = now or datetime.now(UTC)
    payload = {
        "sub": str(user["id"]),
        "email": user["email"],
        "iat": issued,
        "exp": issued + TOKEN_LIFETIME,
        "https://hasura.io/jwt/claims": {
            "x-hasura-allowed-roles": ["user"],
            "x-hasura-default-role": "user",
            "x-hasura-user-id": str(user["id"]),
        },
    }
    return jwt.encode(payload, secret, algorithm="HS256")


def get_token_from_header(secret: str) -> tuple[dict[str, Any] | None, str]:
    """Reads the request's `Authorization: Bearer` token.

    Returns:
        `(claims, "")` for a valid token. Otherwise `(None, refusal)`, where `refusal` is a fixed
        message saying whether the header is missing or malformed, or the token is invalid,
        expired or has no email.
    """
    auth_header = request.headers.get("Authorization", "")
    if not auth_header:
        return None, "Missing bearer token."
    scheme, _, token = auth_header.partition(" ")
    if scheme.lower() != "bearer" or not token:
        return None, "Bearer token malformed."
    try:
        claims = jwt.decode(
            token, secret, algorithms=["HS256"], options={"require": ["exp", "email"]}
        )
    except jwt.InvalidTokenError:
        return None, "Invalid token"
    return claims, ""


def _message(text: str, status: int) -> tuple[Response, int]:
    return jsonify({"message": text}), status


def _action_input[T: BaseModel](model: type[T]) -> T:
    body = request.get_json(silent=True) or {}
    return model.model_validate(body.get("input") or {})


def create_app(settings: Settings, permit: Permit, client: HasuraClient) -> Flask:
    """Returns the Flask app, using `permit` for checks and `client` for Hasura."""
    app = Flask(__name__)
    jwt_secret = settings.jwt_secret.get_secret_value()

    @app.errorhandler(ValidationError)
    def invalid_input(error: ValidationError) -> tuple[Response, int]:
        first = error.errors()[0]
        field = ".".join(str(part) for part in first["loc"])
        return _message(f"Invalid {field}: {first['msg']}", 400)

    @app.errorhandler(httpx.HTTPError)
    def hasura_unreachable(error: httpx.HTTPError) -> tuple[Response, int]:
        logger.error("Hasura request failed: %s", error)
        return _message("Hasura is unavailable", 502)

    @app.errorhandler(HasuraError)
    def hasura_refused(error: HasuraError) -> tuple[Response, int]:
        logger.error("Hasura refused the request (%s): %s", error.code, error)
        return _message("Hasura refused the request", 502)

    @app.post("/signup")
    def signup_handler() -> tuple[Response, int]:
        args = _action_input(SignupArgs)
        try:
            user = client.create_user(args.email, Password.hash(args.password), args.animal)
        except HasuraError as error:
            # The `user` table's only constraint is the unique email.
            if error.code == "constraint-violation":
                return _message("This email is already registered", 400)
            raise

        # Let Permit know of the new user. The email is the user's key (in production, a stable
        # ID is better). The role is only assigned when Permit doesn't know the user yet.
        try:
            permit.api.users.sync(
                {
                    "key": user["email"],
                    "email": user["email"],
                    "role_assignments": [{"role": SIGNUP_ROLE, "tenant": TENANT}],
                }
            )
        except (PermitApiError, PermitConnectionError) as error:
            logger.error("Permit did not take the new user %s: %s", user["email"], error)
            client.delete_user(user["id"])
            return _message("Could not register the user with Permit; try again", 502)
        except ValueError as error:
            # The SDK refuses a key that can't go in a URL path, such as an email with a `/`.
            logger.error("The email of the new user can't be a Permit user key: %s", error)
            client.delete_user(user["id"])
            return _message("This email can't be used as a Permit user key", 400)

        return jsonify({"id": user["id"], "email": user["email"], "animal": user["animal"]}), 200

    @app.post("/login")
    def login_handler() -> tuple[Response, int]:
        args = _action_input(LoginArgs)
        user = client.find_user_by_email(args.email)
        stored_hash = UNKNOWN_USER_HASH if user is None else user["password"]
        try:
            Password.verify(stored_hash, args.password)
        except (VerificationError, InvalidHashError):
            return _message("Invalid credentials", 401)
        if user is None:
            return _message("Invalid credentials", 401)
        if Password.check_needs_rehash(user["password"]):
            client.update_password(user["id"], Password.hash(args.password))
        return jsonify({"token": generate_token(user, jwt_secret)}), 200

    @app.get("/animals")
    def list_animals() -> tuple[Response, int]:
        token, refusal = get_token_from_header(jwt_secret)
        if token is None:
            return _message(refusal, 401)
        # The email is the user's key in Permit (in production, a stable ID is better).
        user_key = token["email"]
        try:
            # Enforce app-level access with Permit: the policy editor decides, in real time.
            allowed = permit.check(user_key, "list", "animals")
        except PermitConnectionError as error:
            logger.error("The PDP did not answer: %s", error)
            return _message("The authorization service is unavailable", 503)
        if not allowed:
            return _message("Not allowed", 403)
        return jsonify(client.list_animals()), 200

    return app


def create_app_from_env() -> Flask:
    """Builds the app from the environment. Gunicorn's entry point."""
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    # httpx logs every request to Hasura at INFO.
    logging.getLogger("httpx").setLevel(logging.WARNING)
    settings = Settings()
    client = HasuraClient.connect(
        settings.hasura_graphql_url, settings.hasura_admin_secret.get_secret_value()
    )
    return create_app(settings, create_permit(settings), client)
