"""Shared fixtures: the stand-in PDP on a local port, a recording model, and the API client."""

import json
import re
import threading
from collections.abc import Awaitable, Callable, Iterator, Sequence
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from langchain_core.callbacks import CallbackManagerForLLMRun
from langchain_core.embeddings import Embeddings
from langchain_core.language_models import BaseChatModel
from langchain_core.messages import AIMessage, BaseMessage
from langchain_core.outputs import ChatGeneration, ChatResult
from pydantic import SecretStr

from app.main import Services, build_services, create_app
from app.records import Catalog, Document, Product, load_catalog
from app.redaction import FIELDS, Level
from app.settings import LlmSettings, PermitSettings
from e2e import mock_pdp
from e2e.mock_llm import ANSWER, embed

API_DIR = Path(__file__).resolve().parents[1]
FIXTURE = API_DIR / "e2e" / "pdp_fixture.json"
EXPECTED = json.loads((API_DIR / "e2e" / "expected_matrix.json").read_text())
PERSONAS = ("callum", "ines", "noor", "odalys", "sefa")


class FakeEmbeddings(Embeddings):
    """The stand-in model's hashed-word vectors, in process."""

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        return [embed(text) for text in texts]

    def embed_query(self, text: str) -> list[float]:
        return embed(text)


class RecordingChatModel(BaseChatModel):
    """Answers with a fixed sentence and keeps every list of messages it was given."""

    calls: list[list[BaseMessage]] = []  # noqa: RUF012 - pydantic copies the default per instance

    @property
    def _llm_type(self) -> str:
        return "recording"

    def _generate(
        self,
        messages: list[BaseMessage],
        stop: list[str] | None = None,
        run_manager: CallbackManagerForLLMRun | None = None,
        **kwargs: Any,
    ) -> ChatResult:
        self.calls.append(list(messages))
        return ChatResult(generations=[ChatGeneration(message=AIMessage(ANSWER))])


@pytest.fixture(scope="session")
def catalog() -> Catalog:
    return load_catalog()


def _serve(allow_all: bool) -> Iterator[str]:
    server = mock_pdp.serve(FIXTURE, 0, allow_all=allow_all)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{server.server_address[1]}"
    server.shutdown()
    server.server_close()


@pytest.fixture(scope="session")
def pdp_server() -> Iterator[str]:
    yield from _serve(allow_all=False)


@pytest.fixture
def pdp_url(pdp_server: str) -> Iterator[str]:
    """The stand-in PDP, at the seed for each test."""
    reset(pdp_server)
    yield pdp_server
    reset(pdp_server)


def reset(url: str) -> None:
    httpx.post(f"{url}/mock/reset", timeout=5).raise_for_status()


def permit_settings(pdp: str) -> PermitSettings:
    return PermitSettings(api_key=SecretStr("permit_key_test"), api_url=pdp, pdp_url=pdp)


LLM_SETTINGS = LlmSettings(
    base_url="http://model.invalid/v1",
    api_key=SecretStr("unused"),
    chat_model="stand-in",
    embedding_model="stand-in",
)


@pytest.fixture
def llm() -> RecordingChatModel:
    return RecordingChatModel()


AppFactory = Callable[..., TestClient]


@pytest.fixture
def make_client(pdp_url: str, llm: RecordingChatModel) -> Iterator[AppFactory]:
    """Builds an API client; keyword arguments change how its services are built."""
    clients: list[TestClient] = []

    def make(pdp: str = pdp_url, per_collection: int = 2, **faults: Any) -> TestClient:
        """`faults` replace the chat's collaborators by name, to break it on purpose."""

        async def build() -> Services:
            services = await build_services(
                permit_settings(pdp), LLM_SETTINGS, llm, FakeEmbeddings(), per_collection
            )
            for name, value in faults.items():
                setattr(services.chat, f"_{name}", value)
            return services

        client = TestClient(create_app(build))
        client.__enter__()
        clients.append(client)
        return client

    yield make
    for client in clients:
        client.__exit__(None, None, None)


@pytest.fixture
def client(make_client: AppFactory) -> TestClient:
    return make_client()


def services_of(client: TestClient) -> Services:
    app = client.app
    assert isinstance(app, FastAPI)
    return app.state.services


def call_in_app[T](client: TestClient, function: Callable[..., Awaitable[T]], *args: object) -> T:
    """Runs an async function on the client's event loop, where its services live."""
    assert client.portal is not None, "the client is started"
    return client.portal.call(function, *args)


def as_user(user: str) -> dict[str, str]:
    return {"X-Demo-User": user}


def expected_levels(change: str | None = None) -> dict[str, dict[str, Level | None]]:
    levels = {user: dict(row) for user, row in EXPECTED["seed"].items()}
    if change:
        for user, row in EXPECTED["changes"][change].items():
            levels[user].update(row)
    return levels


def _pieces(text: str) -> list[str]:
    """A text and its sentences: a leak of part of a body shows as one of its sentences."""
    sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", text) if s.strip()]
    return [text, *sentences]


def field_values(record: Product | Document, name: str) -> list[str]:
    rule = next(
        r
        for r in FIELDS["product" if isinstance(record, Product) else "document"]
        if r.name == name
    )
    raw = getattr(record, rule.source or rule.name)
    return [*_pieces(raw), rule.format(raw)]


def visible_and_hidden(
    catalog: Catalog, levels: dict[str, Level | None]
) -> tuple[set[str], set[str]]:
    """The values a persona may see somewhere, and those hidden from them somewhere."""
    visible: set[str] = set()
    hidden: set[str] = set()
    records: Sequence[Product | Document] = [
        *catalog.products.values(),
        *catalog.documents.values(),
    ]
    for record in records:
        level = levels[record.key]
        resource_type = "product" if isinstance(record, Product) else "document"
        for rule in FIELDS[resource_type]:
            values = field_values(record, rule.name)
            if level is not None and level in rule.shown_at:
                visible.update(values)
            elif level is not None and rule.partial and level in rule.partial.levels:
                visible.add(rule.partial.reduce(getattr(record, rule.name)))
                hidden.update(values)
            else:
                hidden.update(values)
    return visible, hidden


def forbidden(catalog: Catalog, levels: dict[str, Level | None]) -> set[str]:
    """Every value hidden from the persona, minus the values they may see elsewhere."""
    visible, hidden = visible_and_hidden(catalog, levels)
    return {value for value in hidden - visible if not any(value in v for v in visible)}
