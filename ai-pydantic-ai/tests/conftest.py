"""Permit is replaced at the SDK boundary: `check` and `filter_objects` on a real client."""

from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

import pytest
from permit import Permit

from example.agent import PermitDeps, demo_portfolios

type Decide = Callable[[str, str, dict[str, Any]], bool]


@dataclass
class Check:
    user: str
    action: str
    resource: dict[str, Any]


@dataclass
class FakePdp:
    """Answers checks with `decide` and records them."""

    decide: Decide
    checks: list[Check] = field(default_factory=list[Check])
    error: Exception | None = None

    async def check(
        self, user: str, action: str, resource: dict[str, Any], context: object = None
    ) -> bool:
        if self.error is not None:
            raise self.error
        self.checks.append(Check(user, action, resource))
        return self.decide(user, action, resource)

    async def filter_objects(
        self, user: str, action: str, context: object, resources: list[dict[str, Any]]
    ) -> list[dict[str, Any]]:
        allowed: list[dict[str, Any]] = []
        for resource in resources:
            if await self.check(user, action, resource):
                allowed.append(resource)
        return allowed

    def actions(self) -> list[str]:
        return [check.action for check in self.checks]


def allow_all(_user: str, _action: str, _resource: dict[str, Any]) -> bool:
    return True


def deny_all(_user: str, _action: str, _resource: dict[str, Any]) -> bool:
    return False


@pytest.fixture
def pdp(monkeypatch: pytest.MonkeyPatch) -> tuple[Permit, FakePdp]:
    permit = Permit(token='test-token', pdp='http://pdp.invalid')  # noqa: S106 - not a secret
    fake = FakePdp(allow_all)
    monkeypatch.setattr(permit, 'check', fake.check)
    monkeypatch.setattr(permit, 'filter_objects', fake.filter_objects)
    return permit, fake


@pytest.fixture
def deps(pdp: tuple[Permit, FakePdp]) -> PermitDeps:
    return PermitDeps(permit=pdp[0], user_id='user@example.com', portfolios=demo_portfolios())


@pytest.fixture
def fake(pdp: tuple[Permit, FakePdp]) -> FakePdp:
    return pdp[1]
