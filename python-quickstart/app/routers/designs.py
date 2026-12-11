"""Designs and their comments.

Who may do what:

- `create` and `read` come from the user's role (RBAC).
- `edit` and `delete` of a design: a manager may change any design (RBAC); a creator only the
  designs whose `creator` attribute is their own key (ABAC, the `own_design` resource set).
"""

from fastapi import APIRouter, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.authz import TENANT, PermitDep, design_resource, require
from app.database import SessionDep
from app.models import Comment, Design
from app.schemas import CommentIn, CommentOut, DesignIn, DesignOut, DesignUpdate
from app.security import CurrentUser

router = APIRouter(prefix="/designs", tags=["designs"])


async def _get_design(session: AsyncSession, design_id: int) -> Design:
    design = await session.get(Design, design_id)
    if design is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail=f"No design {design_id}")
    return design


@router.get("")
async def list_designs(
    user: CurrentUser, session: SessionDep, permit: PermitDep
) -> list[DesignOut]:
    """Lists every design. Every role may read designs."""
    await require(permit, user, "read", "design")
    designs = await session.scalars(select(Design).order_by(Design.id))
    return [DesignOut.model_validate(design) for design in designs]


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_design(
    body: DesignIn, user: CurrentUser, session: SessionDep, permit: PermitDep
) -> DesignOut:
    """Creates a design. Creators and managers may; readers may not."""
    await require(permit, user, "create", "design")
    design = Design(title=body.title, description=body.description, creator_email=user.email)
    session.add(design)
    await session.flush()

    # Permit write: the design as a resource instance, with its creator for the ABAC rules, and
    # the creator as its `owner`, which the comments on it derive their `moderator` role from.
    await permit.api.resource_instances.create(
        {
            "resource": "design",
            "key": str(design.id),
            "tenant": TENANT,
            "attributes": {"creator": user.email},
        }
    )
    await permit.api.role_assignments.assign(
        {
            "user": user.email,
            "role": "owner",
            "resource_instance": f"design:{design.id}",
            "tenant": TENANT,
        }
    )

    await session.commit()
    return DesignOut.model_validate(design)


@router.get("/{design_id}")
async def get_design(
    design_id: int, user: CurrentUser, session: SessionDep, permit: PermitDep
) -> DesignOut:
    """Returns one design."""
    design = await _get_design(session, design_id)
    await require(permit, user, "read", design_resource(design))
    return DesignOut.model_validate(design)


@router.patch("/{design_id}")
async def edit_design(
    design_id: int, body: DesignUpdate, user: CurrentUser, session: SessionDep, permit: PermitDep
) -> DesignOut:
    """Changes a design's title or description: a manager's any design, a creator's their own."""
    design = await _get_design(session, design_id)
    await require(permit, user, "edit", design_resource(design))
    if body.title is not None:
        design.title = body.title
    if body.description is not None:
        design.description = body.description
    await session.commit()
    return DesignOut.model_validate(design)


@router.delete("/{design_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_design(
    design_id: int, user: CurrentUser, session: SessionDep, permit: PermitDep
) -> None:
    """Deletes a design and its comments: a manager's any design, a creator's their own."""
    design = await _get_design(session, design_id)
    await require(permit, user, "delete", design_resource(design))
    comment_ids = list(
        await session.scalars(select(Comment.id).where(Comment.design_id == design.id))
    )
    await session.delete(design)
    await session.flush()

    # Permit write: the design's and its comments' resource instances, with their role
    # assignments and relations.
    for comment_id in comment_ids:
        await permit.api.resource_instances.delete(f"comment:{comment_id}")
    await permit.api.resource_instances.delete(f"design:{design.id}")

    await session.commit()


@router.get("/{design_id}/comments")
async def list_comments(
    design_id: int, user: CurrentUser, session: SessionDep, permit: PermitDep
) -> list[CommentOut]:
    """Lists a design's comments. Every role may read comments."""
    design = await _get_design(session, design_id)
    await require(permit, user, "read", "comment")
    comments = await session.scalars(
        select(Comment).where(Comment.design_id == design.id).order_by(Comment.id)
    )
    return [CommentOut.model_validate(comment) for comment in comments]


@router.post("/{design_id}/comments", status_code=status.HTTP_201_CREATED)
async def create_comment(
    design_id: int, body: CommentIn, user: CurrentUser, session: SessionDep, permit: PermitDep
) -> CommentOut:
    """Comments on a design. Every role may comment."""
    design = await _get_design(session, design_id)
    await require(permit, user, "create", "comment")
    comment = Comment(content=body.content, design_id=design.id, author_email=user.email)
    session.add(comment)
    await session.flush()

    # Permit write: the comment as a resource instance, with its author for the ABAC rules, and
    # the relation that makes the design its parent (ReBAC).
    await permit.api.resource_instances.create(
        {
            "resource": "comment",
            "key": str(comment.id),
            "tenant": TENANT,
            "attributes": {"author": user.email},
        }
    )
    await permit.api.relationship_tuples.create(
        {
            "subject": f"design:{design.id}",
            "relation": "parent",
            "object": f"comment:{comment.id}",
            "tenant": TENANT,
        }
    )

    await session.commit()
    return CommentOut.model_validate(comment)
