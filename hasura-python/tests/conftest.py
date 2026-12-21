"""Shared fixtures: the Flask app with Permit faked at the SDK boundary and Hasura in memory.

`FakePermit` stands in for `permit.sync.Permit`: `check` answers with `decide`, and every
`permit.api.<group>.<method>(...)` call is recorded in `calls`, and answers from `results` or raises
from `errors` when the test put something there.
"""

from collections.abc import Callable, Iterator
from typing import Any, cast
from unittest.mock import Mock

import aiohttp
import pytest
from argon2 import PasswordHasher
from flask.testing import FlaskClient
from permit import PermitAlreadyExistsError, PermitApiError, PermitNotFoundError
from permit.api.models import ErrorCode, ErrorDetails
from permit.sync import Permit
from pydantic import SecretStr

from app import create_app
from config import Settings
from hasura import HasuraClient, HasuraError, StoredUser

JWT_SECRET = "x" * 40


class _FakeApiGroup:
    def __init__(self, name: str, permit: "FakePermit") -> None:
        self._name = name
        self._permit = permit

    def __getattr__(self, method: str) -> Callable[..., Any]:
        call_name = f"{self._name}.{method}"

        def record(*args: Any, **kwargs: Any) -> Any:
            self._permit.calls.append((call_name, args, kwargs))
            error = self._permit.errors.get(call_name)
            if error is not None:
                raise error
            result = self._permit.results.get(call_name)
            return result(*args, **kwargs) if callable(result) else result

        return record


class _FakeApi:
    def __init__(self, permit: "FakePermit") -> None:
        self._permit = permit

    def __getattr__(self, group: str) -> _FakeApiGroup:
        return _FakeApiGroup(group, self._permit)


class FakePermit:
    """Records what the code asks Permit, and answers as the test says."""

    def __init__(self) -> None:
        self.checks: list[tuple[Any, str, Any]] = []
        self.calls: list[tuple[str, tuple[Any, ...], dict[str, Any]]] = []
        self.errors: dict[str, BaseException] = {}
        self.results: dict[str, Any] = {}
        self.check_error: BaseException | None = None
        self.decide: Callable[[Any, str, Any], bool] = lambda _user, _action, _resource: True
        self.api = _FakeApi(self)

    def check(self, user: Any, action: str, resource: Any, context: Any = None) -> bool:
        self.checks.append((user, action, resource))
        if self.check_error is not None:
            raise self.check_error
        return self.decide(user, action, resource)

    def call_names(self) -> list[str]:
        return [name for name, _args, _kwargs in self.calls]

    def calls_named(self, name: str) -> list[tuple[Any, ...]]:
        return [args for call, args, _kwargs in self.calls if call == name]

    def as_sdk(self) -> Permit:
        """This fake, typed as the SDK client it stands in for."""
        return cast("Permit", self)


class FakeHasura:
    """Keeps the `user` table in memory, with the methods of `HasuraClient`."""

    def __init__(self) -> None:
        self.users: dict[int, StoredUser] = {}
        self.next_id = 1
        self.error: BaseException | None = None

    def _fail_if_told(self) -> None:
        if self.error is not None:
            raise self.error

    def find_user_by_email(self, email: str) -> StoredUser | None:
        self._fail_if_told()
        return next((u for u in self.users.values() if u["email"] == email), None)

    def create_user(self, email: str, password_hash: str, animal: str | None) -> StoredUser:
        self._fail_if_told()
        if self.find_user_by_email(email) is not None:
            msg = (
                'Uniqueness violation. duplicate key value violates unique constraint "user_email"'
            )
            raise HasuraError(msg, "constraint-violation")
        user: StoredUser = {
            "id": self.next_id,
            "email": email,
            "password": password_hash,
            "animal": animal,
        }
        self.users[self.next_id] = user
        self.next_id += 1
        return user

    def update_password(self, user_id: int, password_hash: str) -> None:
        self._fail_if_told()
        self.users[user_id]["password"] = password_hash

    def delete_user(self, user_id: int) -> None:
        self._fail_if_told()
        del self.users[user_id]

    def list_animals(self) -> list[dict[str, Any]]:
        self._fail_if_told()
        users = sorted(self.users.values(), key=lambda u: u["email"])
        return [{"email": u["email"], "animal": u["animal"]} for u in users]

    def as_client(self) -> HasuraClient:
        """This fake, typed as the client it stands in for."""
        return cast("HasuraClient", self)


def _response(status: int) -> Mock:
    response = Mock(spec=aiohttp.ClientResponse)
    response.status = status
    return response


def api_error(status: int = 500) -> PermitApiError:
    return PermitApiError(_response(status), {"detail": "fake failure"})


def already_exists() -> PermitAlreadyExistsError:
    details = ErrorDetails(id="test", title="Exists", error_code=ErrorCode.DUPLICATE_ENTITY)
    return PermitAlreadyExistsError(_response(409), details, {})


def not_found() -> PermitNotFoundError:
    details = ErrorDetails(id="test", title="Not found", error_code=ErrorCode.NOT_FOUND)
    return PermitNotFoundError(_response(404), details, {})


@pytest.fixture
def settings() -> Settings:
    return Settings(
        _env_file=None,
        permit_api_key=SecretStr("test-api-key"),
        hasura_admin_secret=SecretStr("test-admin-secret"),
        jwt_secret=SecretStr(JWT_SECRET),
    )


@pytest.fixture
def permit() -> FakePermit:
    return FakePermit()


@pytest.fixture
def hasura() -> FakeHasura:
    return FakeHasura()


@pytest.fixture
def client(settings: Settings, permit: FakePermit, hasura: FakeHasura) -> Iterator[FlaskClient]:
    app = create_app(settings, permit.as_sdk(), hasura.as_client())
    with app.test_client() as client:
        yield client


@pytest.fixture
def add_user(hasura: FakeHasura) -> Callable[..., StoredUser]:
    """Adds a user with a hashed password to the fake Hasura."""

    def _add(email: str, password: str = "Pass123", animal: str | None = "fox") -> StoredUser:
        return hasura.create_user(email, PasswordHasher().hash(password), animal)

    return _add
