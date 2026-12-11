from httpx import AsyncClient
from permit.exceptions import PermitConnectionError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Comment, Design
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


async def test_list_designs_checks_read_on_the_design_type(
    client: AsyncClient, permit: FakePermit, session: AsyncSession, sign_in: SignIn
) -> None:
    headers = await sign_in(CREATOR)
    design = await add_design(session)

    response = await client.get("/designs", headers=headers)

    assert response.status_code == 200
    assert [item["id"] for item in response.json()] == [design.id]
    assert permit.checks == [(CREATOR, "read", "design")]


async def test_list_designs_is_forbidden_when_permit_denies(
    client: AsyncClient, permit: FakePermit, sign_in: SignIn
) -> None:
    headers = await sign_in(CREATOR)
    permit.decide = deny("read")

    response = await client.get("/designs", headers=headers)

    assert response.status_code == 403
    assert "read" in response.json()["detail"]


async def test_create_design_writes_the_instance_and_its_owner_to_permit(
    client: AsyncClient, permit: FakePermit, session: AsyncSession, sign_in: SignIn
) -> None:
    headers = await sign_in(CREATOR)

    response = await client.post(
        "/designs", json={"title": "Checkout", "description": "v1"}, headers=headers
    )

    assert response.status_code == 201
    created = response.json()
    assert created["creator_email"] == CREATOR
    key = str(created["id"])
    assert permit.checks == [(CREATOR, "create", "design")]
    assert permit.payloads("resource_instances.create") == [
        {"resource": "design", "key": key, "tenant": "default", "attributes": {"creator": CREATOR}}
    ]
    assert permit.payloads("role_assignments.assign") == [
        {
            "user": CREATOR,
            "role": "owner",
            "resource_instance": f"design:{key}",
            "tenant": "default",
        }
    ]
    assert await count(session, Design) == 1


async def test_create_design_is_forbidden_for_a_reader(
    client: AsyncClient, permit: FakePermit, session: AsyncSession, sign_in: SignIn
) -> None:
    headers = await sign_in("reader@example.com")
    permit.decide = deny("create")

    response = await client.post("/designs", json={"title": "Checkout"}, headers=headers)

    assert response.status_code == 403
    assert permit.calls == []
    assert await count(session, Design) == 0


async def test_create_design_saves_nothing_when_a_permit_write_fails(
    client: AsyncClient, permit: FakePermit, session: AsyncSession, sign_in: SignIn
) -> None:
    headers = await sign_in(CREATOR)
    permit.errors["role_assignments.assign"] = api_error()

    response = await client.post("/designs", json={"title": "Checkout"}, headers=headers)

    assert response.status_code == 502
    assert await count(session, Design) == 0


async def test_create_design_rejects_an_empty_title(
    client: AsyncClient, permit: FakePermit, sign_in: SignIn
) -> None:
    headers = await sign_in(CREATOR)

    response = await client.post("/designs", json={"title": ""}, headers=headers)

    assert response.status_code == 422
    assert permit.checks == []


async def test_get_design_checks_the_instance_with_its_creator(
    client: AsyncClient, permit: FakePermit, session: AsyncSession, sign_in: SignIn
) -> None:
    headers = await sign_in(OTHER)
    design = await add_design(session)

    response = await client.get(f"/designs/{design.id}", headers=headers)

    assert response.status_code == 200
    assert permit.checks == [
        (
            OTHER,
            "read",
            {
                "type": "design",
                "key": str(design.id),
                "tenant": "default",
                "attributes": {"creator": CREATOR},
            },
        )
    ]


async def test_get_design_answers_404_for_an_unknown_design_without_asking_permit(
    client: AsyncClient, permit: FakePermit, sign_in: SignIn
) -> None:
    headers = await sign_in(CREATOR)

    response = await client.get("/designs/999", headers=headers)

    assert response.status_code == 404
    assert permit.checks == []


async def test_get_design_is_forbidden_when_permit_denies(
    client: AsyncClient, permit: FakePermit, session: AsyncSession, sign_in: SignIn
) -> None:
    headers = await sign_in(OTHER)
    design = await add_design(session)
    permit.decide = deny("read")

    response = await client.get(f"/designs/{design.id}", headers=headers)

    assert response.status_code == 403


async def test_edit_design_changes_only_the_given_fields(
    client: AsyncClient, permit: FakePermit, session: AsyncSession, sign_in: SignIn
) -> None:
    headers = await sign_in(CREATOR)
    design = await add_design(session)

    response = await client.patch(
        f"/designs/{design.id}", json={"title": "Home v2"}, headers=headers
    )

    assert response.status_code == 200
    assert response.json()["title"] == "Home v2"
    assert response.json()["description"] == "First draft"
    user, action, resource = permit.checks[0]
    assert (user, action, resource["attributes"]) == (CREATOR, "edit", {"creator": CREATOR})


async def test_edit_design_of_someone_else_is_forbidden_and_changes_nothing(
    client: AsyncClient, permit: FakePermit, session: AsyncSession, sign_in: SignIn
) -> None:
    headers = await sign_in(OTHER)
    design = await add_design(session)
    permit.decide = deny("edit")

    response = await client.patch(
        f"/designs/{design.id}", json={"title": "Hacked"}, headers=headers
    )

    assert response.status_code == 403
    await session.refresh(design)
    assert design.title == "Home"


async def test_delete_design_removes_it_its_comments_and_their_permit_instances(
    client: AsyncClient, permit: FakePermit, session: AsyncSession, sign_in: SignIn
) -> None:
    headers = await sign_in(CREATOR)
    design = await add_design(session)
    comment = await add_comment(session, design, OTHER)

    response = await client.delete(f"/designs/{design.id}", headers=headers)

    assert response.status_code == 204
    assert permit.payloads("resource_instances.delete") == [
        f"comment:{comment.id}",
        f"design:{design.id}",
    ]
    session.expunge_all()
    assert await count(session, Design) == 0
    assert await count(session, Comment) == 0


async def test_delete_design_of_someone_else_is_forbidden_and_keeps_it(
    client: AsyncClient, permit: FakePermit, session: AsyncSession, sign_in: SignIn
) -> None:
    headers = await sign_in(OTHER)
    design = await add_design(session)
    permit.decide = deny("delete")

    response = await client.delete(f"/designs/{design.id}", headers=headers)

    assert response.status_code == 403
    assert permit.calls == []
    assert await count(session, Design) == 1


async def test_list_comments_checks_read_on_the_comment_type(
    client: AsyncClient, permit: FakePermit, session: AsyncSession, sign_in: SignIn
) -> None:
    headers = await sign_in(OTHER)
    design = await add_design(session)
    comment = await add_comment(session, design, OTHER)

    response = await client.get(f"/designs/{design.id}/comments", headers=headers)

    assert response.status_code == 200
    assert [item["id"] for item in response.json()] == [comment.id]
    assert permit.checks == [(OTHER, "read", "comment")]


async def test_list_comments_of_an_unknown_design_is_404(
    client: AsyncClient, sign_in: SignIn
) -> None:
    headers = await sign_in(OTHER)

    response = await client.get("/designs/999/comments", headers=headers)

    assert response.status_code == 404


async def test_list_comments_is_forbidden_when_permit_denies(
    client: AsyncClient, permit: FakePermit, session: AsyncSession, sign_in: SignIn
) -> None:
    headers = await sign_in(OTHER)
    design = await add_design(session)
    permit.decide = deny("read")

    response = await client.get(f"/designs/{design.id}/comments", headers=headers)

    assert response.status_code == 403


async def test_create_comment_writes_the_instance_and_its_parent_relation(
    client: AsyncClient, permit: FakePermit, session: AsyncSession, sign_in: SignIn
) -> None:
    headers = await sign_in(OTHER)
    design = await add_design(session)

    response = await client.post(
        f"/designs/{design.id}/comments", json={"content": "Love it"}, headers=headers
    )

    assert response.status_code == 201
    key = str(response.json()["id"])
    assert permit.checks == [(OTHER, "create", "comment")]
    assert permit.payloads("resource_instances.create") == [
        {"resource": "comment", "key": key, "tenant": "default", "attributes": {"author": OTHER}}
    ]
    assert permit.payloads("relationship_tuples.create") == [
        {
            "subject": f"design:{design.id}",
            "relation": "parent",
            "object": f"comment:{key}",
            "tenant": "default",
        }
    ]


async def test_create_comment_is_forbidden_when_permit_denies(
    client: AsyncClient, permit: FakePermit, session: AsyncSession, sign_in: SignIn
) -> None:
    headers = await sign_in(OTHER)
    design = await add_design(session)
    permit.decide = deny("create")

    response = await client.post(
        f"/designs/{design.id}/comments", json={"content": "Love it"}, headers=headers
    )

    assert response.status_code == 403
    assert await count(session, Comment) == 0


async def test_create_comment_on_an_unknown_design_is_404(
    client: AsyncClient, permit: FakePermit, sign_in: SignIn
) -> None:
    headers = await sign_in(OTHER)

    response = await client.post("/designs/999/comments", json={"content": "Hi"}, headers=headers)

    assert response.status_code == 404
    assert permit.calls == []


async def test_a_pdp_that_does_not_answer_is_503(
    client: AsyncClient, permit: FakePermit, sign_in: SignIn
) -> None:
    headers = await sign_in(CREATOR)
    permit.check_error = PermitConnectionError("connection refused")

    response = await client.get("/designs", headers=headers)

    assert response.status_code == 503
    assert "PDP" in response.json()["detail"]


async def test_a_pdp_that_answers_too_late_is_503(
    client: AsyncClient, permit: FakePermit, sign_in: SignIn
) -> None:
    headers = await sign_in(CREATOR)
    permit.check_error = TimeoutError()

    response = await client.get("/designs", headers=headers)

    assert response.status_code == 503
    assert "PDP" in response.json()["detail"]


async def test_root_points_at_the_api_docs(client: AsyncClient) -> None:
    response = await client.get("/")

    assert response.status_code == 200
    assert response.json()["docs"] == "/docs"


async def test_the_api_docs_list_the_permit_errors_of_every_checked_route(
    client: AsyncClient,
) -> None:
    paths = (await client.get("/openapi.json")).json()["paths"]

    for path, operations in paths.items():
        if not path.startswith(("/designs", "/comments")):
            continue
        for method, operation in operations.items():
            assert {"401", "403", "502", "503"} <= operation["responses"].keys(), (method, path)
