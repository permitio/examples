"""The chat backend: sign-in, a WebSocket chat per family member, and the web page.

Run: `uvicorn app.main:app`. The CLI (`client.py`) and the web page both use the same endpoints.
"""

import asyncio
import logging
import secrets
from collections.abc import AsyncGenerator, Callable
from contextlib import AbstractAsyncContextManager, asynccontextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Annotated, Any, Protocol

from fastapi import Depends, FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect, status
from fastapi.security import OAuth2PasswordRequestForm
from fastapi.staticfiles import StaticFiles
from mcp import types
from permit_mcp import Settings as PermitMcpSettings

from app import db
from app.agent import Agent, Model
from app.auth import create_token, read_token, verify_password
from app.config import Settings, get_settings
from app.mcp_session import open_session, server_env, server_parameters
from app.models import make_model

logger = logging.getLogger("app")

STATIC = Path(__file__).parent / "static"
AUTH_TIMEOUT_SECONDS = 10
MAX_MESSAGE_LENGTH = 2000


class McpSession(Protocol):
    """The part of an MCP client session the chat uses."""

    async def list_tools(self) -> types.ListToolsResult:
        """The server's tools."""
        ...

    async def call_tool(
        self, name: str, arguments: dict[str, Any] | None = None
    ) -> types.CallToolResult:
        """Calls a tool."""
        ...


@dataclass(frozen=True)
class Runtime:
    """What the endpoints need, built once at startup."""

    settings: Settings
    token_secret: str
    model: Model
    model_name: str
    # Starts the MCP server of the user with this username.
    sessions: Callable[[str], AbstractAsyncContextManager[McpSession]]


def build_runtime(settings: Settings) -> Runtime:
    """Checks the settings, creates the database and picks the model."""
    # Fails here, not in the first chat, when permit-mcp refuses a setting. No server starts.
    PermitMcpSettings.from_env(server_env(settings, "nobody"))
    db.init_db(settings.db_path)
    model_name = {
        "gemini": settings.gemini_model,
        "ollama": f"ollama:{settings.ollama_model}",
        "scripted": "scripted",
    }[settings.provider]
    return Runtime(
        settings=settings,
        token_secret=settings.jwt_secret.get_secret_value() or secrets.token_urlsafe(32),
        model=make_model(settings),
        model_name=model_name,
        sessions=lambda username: open_session(server_parameters(settings, username)),
    )


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    """Builds the runtime when the app starts."""
    logging.basicConfig(level=logging.INFO, format="%(name)s: %(message)s")
    app.state.runtime = build_runtime(get_settings())
    logger.info("Model: %s", app.state.runtime.model_name)
    yield


app = FastAPI(title="Family food ordering with Permit.io", lifespan=lifespan)


def get_runtime(request: Request) -> Runtime:
    """The app's runtime."""
    return request.app.state.runtime


@app.get("/health")
async def health(runtime: Annotated[Runtime, Depends(get_runtime)]) -> dict[str, str]:
    """Whether the app is up, and which model it uses."""
    return {"status": "ok", "model": runtime.model_name}


@app.post("/token")
async def sign_in(
    form: Annotated[OAuth2PasswordRequestForm, Depends()],
    runtime: Annotated[Runtime, Depends(get_runtime)],
) -> dict[str, str]:
    """Checks the username and password, and returns a token for the chat."""
    user = db.get_user(runtime.settings.db_path, form.username)
    if user is None or not verify_password(form.password, user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect username or password",
            headers={"WWW-Authenticate": "Bearer"},
        )
    token = create_token(user.username, runtime.token_secret, runtime.settings.token_minutes)
    return {
        "access_token": token,
        "token_type": "bearer",
        "username": user.username,
        "role": user.role,
    }


async def authenticate(websocket: WebSocket, runtime: Runtime) -> db.User | None:
    """Reads the first message, `{"token": ...}`, and returns its user."""
    try:
        first = await asyncio.wait_for(websocket.receive_json(), AUTH_TIMEOUT_SECONDS)
    except (TimeoutError, ValueError, WebSocketDisconnect):
        return None
    token = first.get("token") if isinstance(first, dict) else None
    username = read_token(token, runtime.token_secret) if isinstance(token, str) else None
    return db.get_user(runtime.settings.db_path, username) if username else None


@app.websocket("/ws/chat")
async def chat(websocket: WebSocket) -> None:
    """One family member's chat: each message goes to the agent, which streams events back.

    The client sends `{"token": ...}` first, then `{"message": ...}` per message. The server
    sends `ready`, then per message any `text`, `tool` and `error` events, and `done`.
    """
    runtime: Runtime = websocket.app.state.runtime
    await websocket.accept()
    user = await authenticate(websocket, runtime)
    if user is None:
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION, reason="Not authenticated")
        return
    async with runtime.sessions(user.username) as session:
        # Caught inside the session, which would wrap it in an ExceptionGroup.
        try:
            tools = (await session.list_tools()).tools
            agent = Agent(runtime.model, session, tools, user.username, user.role)
            await websocket.send_json(
                {
                    "type": "ready",
                    "username": user.username,
                    "role": user.role,
                    "model": runtime.model_name,
                    "tools": agent.tool_names,
                }
            )
            while True:
                data = await websocket.receive_json()
                message = str(data.get("message", "")).strip() if isinstance(data, dict) else ""
                if not message:
                    continue
                try:
                    await agent.send(message[:MAX_MESSAGE_LENGTH], websocket.send_json)
                except WebSocketDisconnect:
                    raise
                except Exception as error:
                    logger.exception("The agent failed on a message from %s", user.username)
                    await websocket.send_json(
                        {"type": "error", "content": f"The agent failed: {error}"}
                    )
                await websocket.send_json({"type": "done"})
        except WebSocketDisconnect:
            logger.info("%s left the chat", user.username)


app.mount("/", StaticFiles(directory=STATIC, html=True), name="static")
