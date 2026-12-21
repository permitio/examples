"""The API's request and response bodies."""

from typing import Annotated, Any

from pydantic import BaseModel, Field

# The characters Permit allows in a user key.
UserKey = Annotated[str, Field(min_length=1, max_length=256, pattern=r"^[A-Za-z0-9|@+\-._]+$")]


class QueryRequest(BaseModel):
    """A question, and the Permit user it is asked for."""

    query: str = Field(min_length=1, max_length=2000, description="The question")
    user_id: UserKey


class Source(BaseModel):
    """A document the answer was written from."""

    document_id: str
    filename: str
    department: str
    author: str
    confidential: bool
    snippet: str


class QueryResponse(BaseModel):
    """The answer, its sources, and the documents the user was allowed to read."""

    answer: str
    sources: list[Source]
    allowed_document_ids: list[str]


class UserPermissionsRequest(BaseModel):
    """A Permit user, and optionally the resource types to list permissions on."""

    user_id: UserKey
    resource_types: list[str] | None = None


class UserPermissionsResponse(BaseModel):
    """The PDP's answer, keyed by resource instance."""

    permissions: dict[str, Any]


class HealthResponse(BaseModel):
    """Whether the API's dependencies answer."""

    status: str
    mongodb: bool
    permit: bool
