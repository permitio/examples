"""The browser test's stand-in PDP must answer as the policy says, or the test proves nothing."""

import json

from app.config import EXAMPLE_DIR
from e2e.mock_pdp import allowed, user_permissions
from scripts.setup_all import expected_readable

GRANTS = json.loads((EXAMPLE_DIR / "e2e" / "pdp_fixture.json").read_text())


def readable(user: str) -> list[str]:
    answer = user_permissions(GRANTS, {"user": {"key": user}, "resource_types": ["document"]})
    return sorted(
        key.partition(":")[2] for key, e in answer.items() if "document:read" in e["permissions"]
    )


def test_fixture_gives_each_user_their_departments_documents():
    expected = expected_readable(EXAMPLE_DIR / "docs")
    assert set(GRANTS) == set(expected)
    for user, documents in expected.items():
        assert readable(user) == documents


def test_entries_have_the_real_pdps_shape():
    answer = user_permissions(GRANTS, {"user": {"key": "user_finance_1"}})
    assert answer["department:finance"] == {
        "tenant": {"key": "default"},
        "resource": {
            "key": "finance",
            "type": "department",
            "attributes": {"name": "Finance Department"},
        },
        "permissions": ["department:view"],
        "roles": ["member"],
    }


def test_unknown_user_gets_nothing():
    assert user_permissions(GRANTS, {"user": {"key": "mallory"}}) == {}


def test_resource_types_filter_and_no_filter():
    everything = user_permissions(GRANTS, {"user": {"key": "user_finance_1"}})
    assert "department:finance" in everything
    only_docs = user_permissions(
        GRANTS, {"user": {"key": "user_finance_1"}, "resource_types": ["document"]}
    )
    assert "department:finance" not in only_docs
    assert set(only_docs) < set(everything)


def check(user: str, action: str, resource: dict[str, str]) -> bool:
    return allowed(GRANTS, {"user": {"key": user}, "action": action, "resource": resource})


def test_allowed_follows_the_grants():
    budget = {"type": "document", "key": "budget_2024_986f89f7"}
    assert check("user_finance_1", "read", budget)
    assert not check("user_marketing_1", "read", budget)
    assert not check("user_finance_1", "delete", budget)
    assert not check("health-check", "read", {"type": "document"})
