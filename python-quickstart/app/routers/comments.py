"""Editing and deleting comments.

Who may do what:

- A manager may edit and delete any comment (RBAC).
- A reader or a creator may edit and delete the comments whose `author` attribute is their own key
  (ABAC, the `own_comment` resource set).
- The owner of a design may delete any comment on it, whoever wrote it (ReBAC): the design is the
  comment's `parent`, and its `owner` role derives the comment's `moderator` role.
"""

from fastapi import APIRouter, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.authz import PermitDep, comment_resource, require
from app.database import SessionDep
from app.models import Comment
from app.schemas import CommentIn, CommentOut
from app.security import CurrentUser

router = APIRouter(prefix="/comments", tags=["comments"])


async def _get_comment(session: AsyncSession, comment_id: int) -> Comment:
    comment = await session.get(Comment, comment_id)
    if comment is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail=f"No comment {comment_id}")
    return comment


@router.patch("/{comment_id}")
async def edit_comment(
    comment_id: int, body: CommentIn, user: CurrentUser, session: SessionDep, permit: PermitDep
) -> CommentOut:
    """Changes a comment's text: a manager's any comment, anyone else's their own."""
    comment = await _get_comment(session, comment_id)
    await require(permit, user, "edit", comment_resource(comment))
    comment.content = body.content
    await session.commit()
    return CommentOut.model_validate(comment)


@router.delete("/{comment_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_comment(
    comment_id: int, user: CurrentUser, session: SessionDep, permit: PermitDep
) -> None:
    """Deletes a comment: its author's, the design owner's, or any comment for a manager."""
    comment = await _get_comment(session, comment_id)
    await require(permit, user, "delete", comment_resource(comment))
    await session.delete(comment)
    await session.flush()

    # Permit write: the comment's resource instance, with its relation to the design.
    await permit.api.resource_instances.delete(f"comment:{comment.id}")

    await session.commit()
