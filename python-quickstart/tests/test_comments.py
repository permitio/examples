from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Comment
from tests.conftest import (
    CREATOR,
    OTHER,
    FakePermit,
    SignIn,
    add_comment,
    add_design,
    api_error,
    count,
    deny,
)


async def test_edit_comment_checks_the_instance_with_its_author(
    client: AsyncClient, permit: FakePermit, session: AsyncSession, sign_in: SignIn
) -> None:
    headers = await sign_in(OTHER)
    comment = await add_comment(session, await add_design(session), OTHER)

    response = await client.patch(
        f"/comments/{comment.id}", json={"content": "Edited"}, headers=headers
    )

    assert response.status_code == 200
    assert response.json()["content"] == "Edited"
    assert permit.checks == [
        (
            OTHER,
            "edit",
            {
                "type": "comment",
                "key": str(comment.id),
                "tenant": "default",
                "attributes": {"author": OTHER},
            },
        )
    ]


async def test_edit_comment_of_someone_else_is_forbidden_and_changes_nothing(
    client: AsyncClient, permit: FakePermit, session: AsyncSession, sign_in: SignIn
) -> None:
    headers = await sign_in(CREATOR)
    comment = await add_comment(session, await add_design(session), OTHER)
    permit.decide = deny("edit")

    response = await client.patch(
        f"/comments/{comment.id}", json={"content": "Edited"}, headers=headers
    )

    assert response.status_code == 403
    await session.refresh(comment)
    assert comment.content == "Nice"


async def test_edit_comment_rejects_empty_content(
    client: AsyncClient, permit: FakePermit, session: AsyncSession, sign_in: SignIn
) -> None:
    headers = await sign_in(OTHER)
    comment = await add_comment(session, await add_design(session), OTHER)

    response = await client.patch(f"/comments/{comment.id}", json={"content": ""}, headers=headers)

    assert response.status_code == 422
    assert permit.checks == []


async def test_delete_comment_removes_it_and_its_permit_instance(
    client: AsyncClient, permit: FakePermit, session: AsyncSession, sign_in: SignIn
) -> None:
    headers = await sign_in(CREATOR)
    comment = await add_comment(session, await add_design(session), OTHER)

    response = await client.delete(f"/comments/{comment.id}", headers=headers)

    assert response.status_code == 204
    assert permit.checks[0][1] == "delete"
    assert permit.payloads("resource_instances.delete") == [f"comment:{comment.id}"]
    session.expunge_all()
    assert await count(session, Comment) == 0


async def test_delete_comment_is_forbidden_when_permit_denies(
    client: AsyncClient, permit: FakePermit, session: AsyncSession, sign_in: SignIn
) -> None:
    headers = await sign_in("reader@example.com")
    comment = await add_comment(session, await add_design(session), OTHER)
    permit.decide = deny("delete")

    response = await client.delete(f"/comments/{comment.id}", headers=headers)

    assert response.status_code == 403
    assert permit.calls == []
    assert await count(session, Comment) == 1


async def test_delete_comment_keeps_it_when_the_permit_write_fails(
    client: AsyncClient, permit: FakePermit, session: AsyncSession, sign_in: SignIn
) -> None:
    headers = await sign_in(CREATOR)
    comment = await add_comment(session, await add_design(session), OTHER)
    permit.errors["resource_instances.delete"] = api_error()

    response = await client.delete(f"/comments/{comment.id}", headers=headers)

    assert response.status_code == 502
    session.expunge_all()
    assert await count(session, Comment) == 1


async def test_unknown_comment_is_404_without_asking_permit(
    client: AsyncClient, permit: FakePermit, sign_in: SignIn
) -> None:
    headers = await sign_in(OTHER)

    edit = await client.patch("/comments/999", json={"content": "x"}, headers=headers)
    delete = await client.delete("/comments/999", headers=headers)

    assert (edit.status_code, delete.status_code) == (404, 404)
    assert permit.checks == []
