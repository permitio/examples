"""The secure RAG API: answers questions from the documents Permit says the user may read."""

import asyncio
import logging
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from dataclasses import dataclass
from typing import Annotated, Any

import openai
from fastapi import Depends, FastAPI, Request, status
from fastapi.responses import JSONResponse
from langchain_core.language_models import BaseChatModel
from permit import Permit
from permit.exceptions import PermitConnectionError
from pymongo import MongoClient
from pymongo.errors import PyMongoError

from app.authz import DOCUMENT, create_permit, readable_document_ids
from app.config import get_settings
from app.embeddings import create_embedding_model
from app.models import (
    HealthResponse,
    QueryRequest,
    QueryResponse,
    UserPermissionsRequest,
    UserPermissionsResponse,
)
from app.rag import NOT_ALLOWED, answer, create_llm
from app.store import DocumentStore, documents_collection

logger = logging.getLogger(__name__)

# How many of the permitted documents closest to the question the answer is written from.
TOP_K = 4
# How long a request waits for MongoDB before it fails with 503, like the PDP's 5 seconds.
MONGODB_TIMEOUT_MS = 5000


@dataclass
class Services:
    """What the routes use, created once when the API starts."""

    permit: Permit
    mongo: MongoClient[dict[str, Any]]
    store: DocumentStore
    llm: BaseChatModel | None


def create_services() -> Services:
    """Connects to Permit, MongoDB and (with a key) OpenAI, from the settings."""
    settings = get_settings()
    mongo: MongoClient[dict[str, Any]] = MongoClient(
        settings.mongodb_uri.get_secret_value(), serverSelectionTimeoutMS=MONGODB_TIMEOUT_MS
    )
    store = DocumentStore(documents_collection(mongo), create_embedding_model(settings))
    return Services(create_permit(settings), mongo, store, create_llm(settings))


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    """Creates the services at start-up and closes the MongoDB client at shutdown."""
    services = create_services()
    app.state.services = services
    yield
    services.mongo.close()


app = FastAPI(
    title="Secure RAG with MongoDB and Permit.io",
    description="Answers questions only from the documents Permit allows the user to read.",
    version="1.0.0",
    lifespan=lifespan,
)


def get_services(request: Request) -> Services:
    """The services the lifespan created."""
    return request.app.state.services


ServicesDep = Annotated[Services, Depends(get_services)]


@app.exception_handler(PermitConnectionError)
async def pdp_unavailable(_: Request, error: PermitConnectionError) -> JSONResponse:
    """The PDP did not answer: nothing is retrieved without a decision."""
    logger.error("PDP request failed: %s", error)
    detail = "The Permit PDP could not be reached. Check that the pdp service is running."
    return JSONResponse(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, content={"detail": detail})


@app.exception_handler(TimeoutError)
async def pdp_timed_out(_: Request, error: TimeoutError) -> JSONResponse:
    """The PDP was too slow: permit 3 raises TimeoutError, not PermitConnectionError, for it."""
    logger.error("PDP request timed out: %s", error)
    detail = "The Permit PDP did not answer in time. Check that the pdp service is running."
    return JSONResponse(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, content={"detail": detail})


@app.exception_handler(PyMongoError)
async def mongodb_unavailable(_: Request, error: PyMongoError) -> JSONResponse:
    """MongoDB failed the search."""
    logger.error("MongoDB request failed: %s", error)
    detail = "MongoDB could not run the search. Check MONGODB_URI and that setup has finished."
    return JSONResponse(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, content={"detail": detail})


@app.exception_handler(openai.APIError)
async def openai_failed(_: Request, error: openai.APIError) -> JSONResponse:
    """OpenAI refused or failed the embedding or the answer.

    OpenAI's message can quote part of the API key, so it goes to the log, not to the caller.
    """
    logger.error("OpenAI request failed: %s", error)
    detail = f"OpenAI failed the request ({type(error).__name__}). The app's log has the details."
    return JSONResponse(status_code=status.HTTP_502_BAD_GATEWAY, content={"detail": detail})


@app.get("/health")
async def health(services: ServicesDep) -> HealthResponse:
    """Whether MongoDB and the PDP answer."""
    try:
        await asyncio.to_thread(services.mongo.admin.command, "ping")
        mongodb_ok = True
    except PyMongoError as error:
        logger.error("MongoDB health check failed: %s", error)
        mongodb_ok = False
    try:
        # Permit check: any answer, allow or deny, shows the PDP is up.
        await services.permit.check("health-check", "read", DOCUMENT)
        permit_ok = True
    except (PermitConnectionError, TimeoutError) as error:
        logger.error("PDP health check failed: %s", error)
        permit_ok = False
    status_text = "ok" if mongodb_ok and permit_ok else "degraded"
    return HealthResponse(status=status_text, mongodb=mongodb_ok, permit=permit_ok)


@app.post("/query")
async def query(request: QueryRequest, services: ServicesDep) -> QueryResponse:
    """Answers `query` for `user_id` from the documents Permit lets that user read.

    1. The PDP lists the `document` instances the user may `read`.
    2. The vector search runs over those documents only.
    3. The answer is written from what the search found.
    """
    allowed_ids = await readable_document_ids(services.permit, request.user_id)
    if not allowed_ids:
        logger.info("User %s may read no documents", request.user_id)
        return QueryResponse(answer=NOT_ALLOWED, sources=[], allowed_document_ids=[])
    docs = await services.store.search(request.query, allowed_ids, TOP_K)
    text, sources = await answer(request.query, docs, allowed_ids, services.llm)
    return QueryResponse(answer=text, sources=sources, allowed_document_ids=allowed_ids)


@app.post("/user-permissions")
async def user_permissions(
    request: UserPermissionsRequest, services: ServicesDep
) -> UserPermissionsResponse:
    """Everything the PDP lets `user_id` do, optionally only on `resource_types`."""
    # Permit check: the PDP's full answer, for looking at what a user may do.
    permissions = await services.permit.get_user_permissions(
        request.user_id, resource_types=request.resource_types
    )
    return UserPermissionsResponse(permissions=permissions)
