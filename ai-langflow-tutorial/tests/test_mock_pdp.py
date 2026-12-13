"""The browser test's mock PDP: its decisions match the policy, and it speaks the PDP's protocol."""

import threading
from collections.abc import Iterator
from http.server import ThreadingHTTPServer
from typing import Any

import pytest
from permit import Permit, PermitConnectionError

from e2e.mock_pdp import load_grants, make_handler
from example.policy import GRANTS, USER_SETS, USERS
from example.setup import PROBES, pdp_matches_policy

API_KEY = 'mock-pdp-key'


def _matches(attributes: dict[str, Any], condition: dict[str, dict[str, Any]]) -> bool:
    ((path, test),) = condition.items()
    ((operator, expected),) = test.items()
    value = attributes.get(path.removeprefix('user.'))
    if operator == 'equals':
        return value == expected
    if operator == 'array_contains':
        return expected in (value or [])
    msg = f'operator {operator} is not evaluated here'
    raise AssertionError(msg)


def policy_grants() -> dict[str, frozenset[str]]:
    """What the policy's ABAC user sets grant each test user."""
    grants: dict[str, frozenset[str]] = {}
    for user in USERS:
        attributes = user.attributes or {}
        permissions: set[str] = set()
        for user_set in USER_SETS:
            conditions = user_set.conditions or {}
            if all(_matches(attributes, c) for c in conditions['allOf']):
                permissions.update(GRANTS[user_set.key])
        grants[user.key] = frozenset(permissions)
    return grants


def test_decisions_match_the_policy() -> None:
    assert load_grants() == policy_grants()


def serve(*, allow_all: bool) -> Iterator[str]:
    handler = make_handler(load_grants(), API_KEY, allow_all=allow_all)
    server = ThreadingHTTPServer(('127.0.0.1', 0), handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield f'http://127.0.0.1:{server.server_address[1]}'
    server.shutdown()
    server.server_close()
    thread.join()


@pytest.fixture
def mock_pdp_url() -> Iterator[str]:
    yield from serve(allow_all=False)


@pytest.fixture
def allow_all_pdp_url() -> Iterator[str]:
    yield from serve(allow_all=True)


async def test_answers_the_setup_probes(mock_pdp_url: str) -> None:
    assert PROBES
    assert await pdp_matches_policy(Permit(token=API_KEY, pdp=mock_pdp_url))


async def test_answers_check_and_bulk_check(mock_pdp_url: str) -> None:
    permit = Permit(token=API_KEY, pdp=mock_pdp_url)

    assert await permit.check('user-001', 'create', {'type': 'booking', 'key': 'booking-1001'})
    assert not await permit.check('user-002', 'search', 'flight')
    assert not await permit.check('someone-else', 'search', 'flight')
    answers = await permit.bulk_check(
        [
            {'user': 'user-001', 'action': 'create', 'resource': 'booking:booking-1001'},
            {'user': 'user-002', 'action': 'create', 'resource': 'booking:booking-1001'},
        ]
    )
    assert answers == [True, False]


async def test_lists_no_role_permissions(mock_pdp_url: str) -> None:
    permit = Permit(token=API_KEY, pdp=mock_pdp_url)

    assert await permit.get_user_permissions('user-001', resource_types=['booking']) == {}


async def test_rejects_another_api_key(mock_pdp_url: str) -> None:
    permit = Permit(token='another-key', pdp=mock_pdp_url)

    with pytest.raises(PermitConnectionError, match='401'):
        await permit.check('user-001', 'search', 'flight')


async def test_allow_all_allows_what_the_policy_denies(allow_all_pdp_url: str) -> None:
    permit = Permit(token=API_KEY, pdp=allow_all_pdp_url)

    assert await permit.check('user-002', 'search', 'flight')
    answers = await permit.bulk_check(
        [{'user': 'user-002', 'action': 'create', 'resource': 'booking:booking-1001'}]
    )
    assert answers == [True]
    assert not await pdp_matches_policy(permit)
