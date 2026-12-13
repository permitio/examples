"""The API: records at the caller's level, document sharing, and the chat.

Run: `uvicorn app.main:create_app --factory`. Every route but `/healthz` needs `X-Demo-User`.
"""

import logging
from collections.abc import AsyncGenerator, Awaitable, Callable
from contextlib import asynccontextmanager
from dataclasses import asdict, dataclass
from typing import Annotated, Any

from aiohttp import ClientError
from fastapi import Depends, FastAPI, HTTPException, Request, status
from fastapi.responses import JSONResponse
from langchain_core.embeddings import Embeddings
from langchain_core.language_models import BaseChatModel
from langchain_openai import ChatOpenAI, OpenAIEmbeddings
from permit import Permit
from permit.exceptions import PermitConnectionError
from pydantic import BaseModel, Field

from app import access
from app.access import ShareLevel
from app.chat import PER_COLLECTION, Chat, ModelUnavailableError, permit_document_retrievers
from app.identity import persona_from
from app.index import build_index
from app.records import Catalog, Document, Persona, Product, load_catalog
from app.redaction import Level, render
from app.settings import LlmSettings, PermitSettings, load_llm_settings, load_permit_settings

logger = logging.getLogger("app")

NOT_FOUND = "Not found"
LINE_ORDER = ("plush", "kites", "games")
STAGE_ORDER = ("released", "announced", "unreleased")


@dataclass(frozen=True)
class Services:
    """What the routes use, built once at start."""

    catalog: Catalog
    permit: Permit
    chat: Chat
    llm_base_url: str


async def build_services(
    permit_settings: PermitSettings,
    llm_settings: LlmSettings,
    llm: BaseChatModel,
    embeddings: Embeddings,
    per_collection: int = PER_COLLECTION,
) -> Services:
    """Loads the records, builds the index and wires the chat.

    `per_collection` is how many passages each collection's search returns.
    """
    catalog = load_catalog()
    index = await build_index(catalog, embeddings)
    permit = access.create_permit(permit_settings)
    chat = Chat(
        permit=permit,
        catalog=catalog,
        index=index,
        llm=llm,
        document_retrievers=permit_document_retrievers(permit_settings, index, llm, per_collection),
        per_collection=per_collection,
    )
    return Services(catalog, permit, chat, llm_settings.base_url)


async def services_from_env() -> Services:
    """The services for the environment's Permit, PDP and model endpoint."""
    permit_settings = load_permit_settings()
    llm_settings = load_llm_settings()
    llm = ChatOpenAI(
        base_url=llm_settings.base_url,
        api_key=llm_settings.api_key,
        model=llm_settings.chat_model,
        temperature=0,
        max_retries=1,
        timeout=180,
    )
    # Not every OpenAI-compatible endpoint takes token arrays, so send the text.
    embeddings = OpenAIEmbeddings(
        base_url=llm_settings.base_url,
        api_key=llm_settings.api_key,
        model=llm_settings.embedding_model,
        check_embedding_ctx_length=False,
    )
    return await build_services(permit_settings, llm_settings, llm, embeddings)


class ShareRequest(BaseModel):
    """The level to share a document at."""

    level: ShareLevel


class ChatRequest(BaseModel):
    """A question for the assistant."""

    question: str = Field(min_length=1, max_length=2000)


def _services(request: Request) -> Services:
    return request.app.state.services


ServicesDep = Annotated[Services, Depends(_services)]


def _persona(request: Request, services: ServicesDep) -> Persona:
    return persona_from(request, services.catalog)


PersonaDep = Annotated[Persona, Depends(_persona)]


def _not_found() -> HTTPException:
    # The same answer for a key that does not exist and one the caller may not see.
    return HTTPException(status.HTTP_404_NOT_FOUND, NOT_FOUND)


async def _visible_document(
    services: Services, persona: Persona, key: str
) -> tuple[Document, Level]:
    document = services.catalog.documents.get(key)
    if document is None:
        raise _not_found()
    levels = await access.levels_for(services.permit, persona.key, [document])
    level = levels[document.key]
    if level is None:
        raise _not_found()
    return document, level


async def _shareable_document(services: Services, persona: Persona, key: str) -> Document:
    document, _level = await _visible_document(services, persona, key)
    if not await access.can_share(services.permit, persona.key, document):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the document's owners can share it")
    return document


async def _shares_json(services: Services, document: Document) -> list[dict[str, str]]:
    personas = services.catalog.personas
    shares = await access.list_shares(services.permit, document, personas)
    return [
        {"user": user, "name": personas[user].name, "level": level}
        for user, level in sorted(shares.items())
    ]


def _product_order(product: Product) -> tuple[int, int]:
    return LINE_ORDER.index(product.line), STAGE_ORDER.index(product.stage)


def create_app(build: Callable[[], Awaitable[Services]] = services_from_env) -> FastAPI:
    """The FastAPI app. `build` makes its services when the app starts."""

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
        app.state.services = await build()
        logger.info("index built; serving")
        yield

    app = FastAPI(title="Dapplewren records API", lifespan=lifespan)

    @app.exception_handler(PermitConnectionError)
    @app.exception_handler(ClientError)
    async def pdp_unavailable(_request: Request, error: Exception) -> JSONResponse:
        logger.error("PDP request failed: %s", type(error).__name__)
        return JSONResponse(
            {"detail": "The Permit PDP cannot be reached, so nothing can be shown."},
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        )

    @app.exception_handler(ModelUnavailableError)
    async def model_unavailable(request: Request, error: Exception) -> JSONResponse:
        url = request.app.state.services.llm_base_url
        logger.error("model call failed: %s", error)
        return JSONResponse(
            {"detail": f"The model endpoint at {url} did not answer ({error})."},
            status_code=status.HTTP_502_BAD_GATEWAY,
        )

    @app.get("/healthz")
    async def healthz() -> dict[str, str]:
        return {"status": "ok"}

    @app.get("/api/personas")
    async def personas(services: ServicesDep, _persona: PersonaDep) -> list[dict[str, Any]]:
        return [asdict(p) for p in services.catalog.personas.values()]

    @app.get("/api/products")
    async def products(services: ServicesDep, persona: PersonaDep) -> list[dict[str, Any]]:
        records = sorted(services.catalog.products.values(), key=_product_order)
        levels = await access.levels_for(services.permit, persona.key, records)
        return [
            render(record, level).to_json() | {"line": record.line}
            for record in records
            if (level := levels[record.key]) is not None
        ]

    @app.get("/api/products/{key}")
    async def product(key: str, services: ServicesDep, persona: PersonaDep) -> dict[str, Any]:
        record = services.catalog.products.get(key)
        if record is None:
            raise _not_found()
        documents = services.catalog.documents_of(record)
        levels = await access.levels_for(services.permit, persona.key, [record, *documents])
        level = levels[record.key]
        if level is None:
            raise _not_found()
        return {
            "product": render(record, level).to_json() | {"line": record.line},
            "documents": [
                render(doc, doc_level).to_json()
                for doc in documents
                if (doc_level := levels[doc.key]) is not None
            ],
        }

    @app.get("/api/documents/{key}")
    async def document(key: str, services: ServicesDep, persona: PersonaDep) -> dict[str, Any]:
        record, level = await _visible_document(services, persona, key)
        return {
            "document": render(record, level).to_json(),
            "product_key": record.product,
            "can_share": await access.can_share(services.permit, persona.key, record),
        }

    @app.get("/api/documents/{key}/shares")
    async def shares(key: str, services: ServicesDep, persona: PersonaDep) -> list[dict[str, str]]:
        record = await _shareable_document(services, persona, key)
        return await _shares_json(services, record)

    @app.put("/api/documents/{key}/shares/{user}")
    async def put_share(
        key: str, user: str, body: ShareRequest, services: ServicesDep, persona: PersonaDep
    ) -> list[dict[str, str]]:
        record = await _shareable_document(services, persona, key)
        if user not in services.catalog.personas or user == persona.key:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_CONTENT, "Share with one of the other personas"
            )
        await access.share(services.permit, record, user, body.level)
        logger.info("%s shared %s with %s at %s", persona.key, record.key, user, body.level)
        return await _shares_json(services, record)

    @app.delete("/api/documents/{key}/shares/{user}")
    async def delete_share(
        key: str, user: str, services: ServicesDep, persona: PersonaDep
    ) -> list[dict[str, str]]:
        record = await _shareable_document(services, persona, key)
        if user not in services.catalog.personas:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_CONTENT, "Unshare with one of the personas"
            )
        await access.unshare(services.permit, record, user)
        logger.info("%s unshared %s with %s", persona.key, record.key, user)
        return await _shares_json(services, record)

    @app.post("/api/chat")
    async def chat(body: ChatRequest, services: ServicesDep, persona: PersonaDep) -> dict[str, Any]:
        answer = await services.chat.ask(persona.key, body.question)
        return asdict(answer)

    return app
