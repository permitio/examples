"""Shared fixtures: the app on an in-memory SQLite database, with Permit faked at the SDK boundary.

`FakePermit` stands in for `permit.Permit`: `check` answers with `decide`, and every
`permit.api.<group>.<method>(...)` call is recorded in `calls`, and answers from `results` or raises
from `errors` when the test put something there.
"""

from collections.abc import AsyncIterator, Callable
from typing import Any, cast
from unittest.mock import Mock

import aiohttp
import pytest
from httpx import ASGITransport, AsyncClient
from permit import Permit
from permit.api.models import ErrorCode, ErrorDetails
from permit.exceptions import PermitAlreadyExistsError, PermitApiError, PermitNotFoundError
from pydantic import SecretStr
from sqlalchemy import event, func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.config import Settings, get_settings
from app.database import create_sessionmaker
from app.main import create_app
from app.models import Base, Comment, Design, User
from app.security import create_token, hash_password

TOKEN_SECRET = "test-token-secret-that-is-long-enough"

SignIn = Callable[[str], Any]
CREATOR = "creator@example.com"
OTHER = "other@example.com"


def deny(action: str) -> Callable[[Any, str, Any], bool]:
    return lambda _user, checked, _resource: checked != action


async def add_user(session: AsyncSession, email: str) -> None:
    if await session.get(User, email) is None:
        session.add(User(email=email, name=email.split("@")[0], password_hash=hash_password("x")))
        await session.commit()


async def add_design(session: AsyncSession, creator: str = CREATOR) -> Design:
    await add_user(session, creator)
    design = Design(title="Home", description="First draft", creator_email=creator)
    session.add(design)
    await session.commit()
    return design


async def add_comment(session: AsyncSession, design: Design, author: str) -> Comment:
    await add_user(session, author)
    comment = Comment(content="Nice", design_id=design.id, author_email=author)
    session.add(comment)
    await session.commit()
    return comment


async def count(session: AsyncSession, model: type[Design] | type[Comment]) -> int:
    return await session.scalar(select(func.count()).select_from(model)) or 0


class _FakeApiGroup:
    def __init__(self, name: str, permit: "FakePermit") -> None:
        self._name = name
        self._permit = permit

    def __getattr__(self, method: str) -> Callable[..., Any]:
        call_name = f"{self._name}.{method}"

        async def record(*args: Any, **kwargs: Any) -> Any:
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
    """Records what the app asks Permit, and answers as the test says."""

    def __init__(self) -> None:
        self.checks: list[tuple[Any, str, Any]] = []
        self.calls: list[tuple[str, tuple[Any, ...], dict[str, Any]]] = []
        self.errors: dict[str, BaseException] = {}
        self.results: dict[str, Any] = {}
        self.check_error: BaseException | None = None
        self.decide: Callable[[Any, str, Any], bool] = lambda _user, _action, _resource: True
        self.api = _FakeApi(self)

    async def check(self, user: Any, action: str, resource: Any, context: Any = None) -> bool:
        self.checks.append((user, action, resource))
        if self.check_error is not None:
            raise self.check_error
        return self.decide(user, action, resource)

    def call_names(self) -> list[str]:
        return [name for name, _args, _kwargs in self.calls]

    def calls_named(self, name: str) -> list[tuple[Any, ...]]:
        return [args for call, args, _kwargs in self.calls if call == name]

    def payloads(self, name: str) -> list[Any]:
        return [args[0] for args in self.calls_named(name)]

    def as_sdk(self) -> Permit:
        """This fake, typed as the SDK client it stands in for."""
        return cast("Permit", self)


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
        database_url="sqlite+aiosqlite:///:memory:",
        token_secret=SecretStr(TOKEN_SECRET),
    )


def _enable_foreign_keys(connection: Any, _record: Any) -> None:
    connection.execute("PRAGMA foreign_keys=ON")


@pytest.fixture
async def sessionmaker() -> AsyncIterator[async_sessionmaker[AsyncSession]]:
    engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    # Postgres enforces foreign keys and their ON DELETE CASCADE; SQLite only when told to.
    event.listen(engine.sync_engine, "connect", _enable_foreign_keys)
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    yield create_sessionmaker(engine)
    await engine.dispose()


@pytest.fixture
async def session(
    sessionmaker: async_sessionmaker[AsyncSession],
) -> AsyncIterator[AsyncSession]:
    async with sessionmaker() as session:
        yield session


@pytest.fixture
def permit() -> FakePermit:
    return FakePermit()


@pytest.fixture
async def client(
    settings: Settings,
    sessionmaker: async_sessionmaker[AsyncSession],
    permit: FakePermit,
) -> AsyncIterator[AsyncClient]:
    app = create_app()
    app.state.sessionmaker = sessionmaker
    app.state.permit = permit
    app.dependency_overrides[get_settings] = lambda: settings
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        yield client


@pytest.fixture
def sign_in(session: AsyncSession) -> Callable[[str], Any]:
    """Adds a user to the database and returns the headers that act as them."""

    async def _sign_in(email: str) -> dict[str, str]:
        if await session.get(User, email) is None:
            session.add(
                User(email=email, name=email.split("@")[0], password_hash=hash_password("x"))
            )
            await session.commit()
        return {"Authorization": f"Bearer {create_token(email, TOKEN_SECRET)}"}

    return _sign_in
