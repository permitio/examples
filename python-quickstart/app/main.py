"""The FastAPI app. Run it with `uvicorn app.main:app`; its API docs are at `/docs`."""

import logging
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, status
from fastapi.responses import JSONResponse
from permit.exceptions import PermitApiError, PermitConnectionError

from app.authz import create_permit
from app.config import get_settings
from app.database import create_engine, create_sessionmaker
from app.routers import auth, comments, designs

logger = logging.getLogger("app")


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    """Connects to the database and creates the Permit client, once per process."""
    settings = get_settings()
    engine = create_engine(settings.database_url)
    app.state.sessionmaker = create_sessionmaker(engine)
    app.state.permit = create_permit(settings)
    try:
        yield
    finally:
        await engine.dispose()


async def _pdp_unreachable(request: Request, error: Exception) -> JSONResponse:
    logger.error("%s %s: the PDP did not answer: %s", request.method, request.url.path, error)
    return JSONResponse(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        content={
            "detail": "Permit's PDP did not answer, so the app can't decide. See the app log."
        },
    )


async def _permit_api_failed(request: Request, error: Exception) -> JSONResponse:
    logger.error("%s %s: a Permit API write failed: %s", request.method, request.url.path, error)
    return JSONResponse(
        status_code=status.HTTP_502_BAD_GATEWAY,
        content={"detail": "Permit's API refused a write, so nothing was saved. See the app log."},
    )


def create_app() -> FastAPI:
    """Builds the app: the routers and the answers to Permit errors."""
    app = FastAPI(
        title="Permit Python quickstart: designs and comments",
        lifespan=lifespan,
    )
    app.include_router(auth.router)
    app.include_router(designs.router)
    app.include_router(comments.router)
    app.add_exception_handler(PermitConnectionError, _pdp_unreachable)
    app.add_exception_handler(PermitApiError, _permit_api_failed)

    @app.get("/", tags=["meta"])
    async def root() -> dict[str, str]:
        """Says where the API docs are."""
        return {"message": "Permit Python quickstart", "docs": "/docs"}

    return app


app = create_app()
