from pathlib import Path

import pytest

from app.config import EXAMPLE_DIR
from scripts.setup_all import expected_readable, wait_for_pdp
from scripts.setup_departments import setup_departments
from scripts.setup_rebac import setup_rebac
from scripts.setup_users import setup_users
from scripts.sync_documents import sync_documents, sync_to_permit
from tests.fakes import BUDGET, FakePermit, FakeStore, as_permit, as_store, make_document


async def test_rebac_model_is_created_then_updated_on_a_rerun():
    permit = FakePermit()
    await setup_rebac(as_permit(permit))
    state = permit.state
    assert set(state.resources) == {"department", "document"}
    assert state.resources["document"]["actions"] == {"read": {"description": "Read the document"}}
    assert state.relations == {("document", "parent")}
    reader = state.roles["document", "reader"]
    assert reader["permissions"] == ["read"]
    assert reader["granted_to"] == {
        "users_with_role": [
            {"role": "member", "on_resource": "department", "linked_by_relation": "parent"}
        ]
    }
    assert state.roles["department", "member"]["permissions"] == ["view"]

    state.calls.clear()
    await setup_rebac(as_permit(permit))
    assert "update role document#reader" in state.calls
    assert "update resource department" in state.calls
    assert state.roles["document", "reader"]["granted_to"] == reader["granted_to"]


async def test_departments_and_users_can_be_set_up_twice():
    permit = FakePermit()
    for _ in range(2):
        await setup_departments(as_permit(permit))
        await setup_users(as_permit(permit))
    state = permit.state
    assert state.instances["department:finance"]["attributes"] == {"name": "Finance Department"}
    assert len([k for k in state.instances if k.startswith("department:")]) == 3
    assert state.users["user_marketing_1"]["email"] == "carol@example.com"
    assert state.assignments == {
        ("user_engineering_1", "member", "department:engineering"),
        ("user_engineering_2", "member", "department:engineering"),
        ("user_marketing_1", "member", "department:marketing"),
        ("user_finance_1", "member", "department:finance"),
    }


async def test_document_gets_its_attributes_and_one_parent():
    permit = FakePermit()
    await sync_to_permit(as_permit(permit), BUDGET)
    await sync_to_permit(as_permit(permit), BUDGET)
    instance = permit.state.instances[f"document:{BUDGET.document_id}"]
    assert instance["attributes"] == {
        "author": "emma",
        "confidential": True,
        "department": "finance",
        "title": BUDGET.document_id,
    }
    assert permit.state.tuples == {
        ("department:finance", "parent", f"document:{BUDGET.document_id}")
    }


async def test_moving_a_document_replaces_its_parent():
    permit = FakePermit()
    await sync_to_permit(as_permit(permit), BUDGET)
    moved = make_document(BUDGET.document_id, "marketing", BUDGET.content)
    await sync_to_permit(as_permit(permit), moved)
    assert permit.state.tuples == {
        ("department:marketing", "parent", f"document:{BUDGET.document_id}")
    }


def write(docs: Path, relative: str, text: str) -> Path:
    path = docs / relative
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)
    return path


async def test_sync_writes_both_sides_and_removes_what_is_gone(tmp_path: Path):
    permit, store = FakePermit(), FakeStore()
    write(tmp_path, "finance/budget.md", "# Budget")
    gone = write(tmp_path, "marketing/old.md", "# Old")
    write(tmp_path, "legal/contract.md", "# Skipped: no such department")
    first = await sync_documents(as_permit(permit), as_store(store), tmp_path)
    assert len(first) == 2

    gone.unlink()
    second = await sync_documents(as_permit(permit), as_store(store), tmp_path)
    assert second == [first[0]]
    assert store.document_ids() == {first[0]}
    assert [k for k in permit.state.instances if k.startswith("document:")] == [
        f"document:{first[0]}"
    ]
    assert permit.state.tuples == {("department:finance", "parent", f"document:{first[0]}")}


async def test_sync_without_permit_writes_mongodb_only(tmp_path: Path):
    store = FakeStore()
    write(tmp_path, "finance/budget.md", "# Budget")
    gone = write(tmp_path, "marketing/old.md", "# Old")
    first = await sync_documents(None, as_store(store), tmp_path)
    assert store.document_ids() == set(first)

    gone.unlink()
    second = await sync_documents(None, as_store(store), tmp_path)
    assert store.document_ids() == set(second) == {first[0]}


def test_expected_readable_follows_the_departments():
    expected = expected_readable(EXAMPLE_DIR / "docs")
    assert expected["user_finance_1"] == ["budget_2024_986f89f7", "revenue_forecast_dc52b11f"]
    assert expected["user_engineering_1"] == expected["user_engineering_2"]
    assert len(expected["user_marketing_1"]) == 2


async def test_wait_for_pdp_returns_once_the_pdp_agrees():
    permit = FakePermit({"user_finance_1": ["b", "a"]})
    await wait_for_pdp(as_permit(permit), {"user_finance_1": ["a", "b"]}, limit_seconds=0)


async def test_wait_for_pdp_times_out_with_what_it_got():
    permit = FakePermit({"user_finance_1": ["a"]})
    with pytest.raises(TimeoutError, match="user_finance_1"):
        await wait_for_pdp(as_permit(permit), {"user_finance_1": ["a", "b"]}, limit_seconds=0)
