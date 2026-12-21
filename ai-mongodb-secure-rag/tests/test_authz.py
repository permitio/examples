from typing import Any

import pytest
from permit.exceptions import PermitConnectionError

from app.authz import readable_document_ids
from tests.fakes import FakePermit, as_permit


class AnsweringPermit:
    def __init__(self, answer: dict[str, Any]) -> None:
        self.answer = answer
        self.asked: list[tuple[str, list[str] | None]] = []

    async def get_user_permissions(
        self, user: str, resource_types: list[str] | None = None
    ) -> dict[str, Any]:
        self.asked.append((user, resource_types))
        return self.answer


async def test_lists_documents_with_read():
    permit = AnsweringPermit(
        {
            "document:b": {"permissions": ["document:read"]},
            "document:a": {"permissions": ["document:read", "document:write"]},
        }
    )
    assert await readable_document_ids(as_permit(permit), "alice") == ["a", "b"]
    assert permit.asked == [("alice", ["document"])]


async def test_skips_other_types_other_actions_and_type_level_entries():
    permit = AnsweringPermit(
        {
            "department:finance": {"permissions": ["department:view"]},
            "document:no-read": {"permissions": ["document:write"]},
            "document": {"permissions": ["document:read"]},
            "document:empty": {},
            "folder:x": {"permissions": ["document:read"]},
        }
    )
    assert await readable_document_ids(as_permit(permit), "bob") == []


async def test_pdp_errors_are_not_swallowed():
    permit = FakePermit()
    permit.pdp_error = PermitConnectionError("PDP down")
    with pytest.raises(PermitConnectionError):
        await readable_document_ids(as_permit(permit), "alice")
