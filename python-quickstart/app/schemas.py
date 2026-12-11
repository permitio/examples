"""Request and response bodies."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field

Role = Literal["reader", "creator", "manager"]


class ErrorOut(BaseModel):
    """Why a request was refused."""

    detail: str


class SignUpRequest(BaseModel):
    """A new user, and the role they get in Permit."""

    email: EmailStr
    name: str = Field(min_length=1, max_length=200)
    password: str = Field(min_length=8, max_length=200)
    role: Role = Field(
        description="The role to assign in Permit. Picking your own role is a demo shortcut."
    )


class SignInRequest(BaseModel):
    """An email and password from sign-up, or of a demo user."""

    email: EmailStr
    password: str


class TokenResponse(BaseModel):
    """A token to send as `Authorization: Bearer <access_token>`."""

    access_token: str
    token_type: Literal["bearer"] = "bearer"  # noqa: S105 - the scheme name, not a secret


class UserOut(BaseModel):
    """A user, with the role assigned in Permit."""

    email: EmailStr
    name: str
    role: Role


class DesignIn(BaseModel):
    """A new design."""

    title: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=5000)


class DesignUpdate(BaseModel):
    """The fields of a design to change."""

    title: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=5000)


class DesignOut(BaseModel):
    """A design."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    title: str
    description: str
    creator_email: str


class CommentIn(BaseModel):
    """A new comment, or a comment's new text."""

    content: str = Field(min_length=1, max_length=5000)


class CommentOut(BaseModel):
    """A comment."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    content: str
    design_id: int
    author_email: str
