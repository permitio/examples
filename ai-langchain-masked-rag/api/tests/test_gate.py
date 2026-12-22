"""The gate drops what the retrieval should not have returned, and the chat fails closed."""

import socket
import time
from typing import Any

import pytest
from fastapi.testclient import TestClient
from langchain_core.callbacks import CallbackManagerForRetrieverRun
from langchain_core.documents import Document as Passage
from langchain_core.retrievers import BaseRetriever
from langchain_core.tools import BaseTool

from app import access
from app.chat import REFUSAL
from app.index import passage_for
from app.records import Catalog, load_catalog
from tests.conftest import AppFactory, RecordingChatModel, as_user, services_of

QUESTION = {"question": "What does the Humblerook costing sheet say?"}


class LeakyRetriever(BaseRetriever):
    """A broken retrieval: returns the costing sheet at full to anyone."""

    def _get_relevant_documents(
        self, query: str, *, run_manager: CallbackManagerForRetrieverRun
    ) -> list[Passage]:
        catalog = load_catalog()
        return [passage_for(catalog.documents["humblerook-costing"], "full")]


class EmptyRetriever(BaseRetriever):
    def _get_relevant_documents(
        self, query: str, *, run_manager: CallbackManagerForRetrieverRun
    ) -> list[Passage]:
        return []


class FailingCheckTool(BaseTool):
    """A check tool whose PDP call failed: the answer LangchainPermissionsCheckTool gives then."""

    name: str = "permission_check"
    description: str = "always fails"

    def _run(self, *args: Any, **kwargs: Any) -> dict[str, Any]:
        return {"allowed": False, "error": "PermitConnectionError"}


def test_a_wrong_retrieval_is_dropped_by_the_gate(make_client: AppFactory, llm: RecordingChatModel):
    client = make_client(document_retrievers=lambda user, level: LeakyRetriever())
    answer = client.post("/api/chat", headers=as_user("callum"), json=QUESTION).json()
    assert "humblerook-costing" not in [s["key"] for s in answer["sources"]]
    assert not any("9.52" in passage for passage in answer["context"])
    for messages in llm.calls:
        assert "9.52" not in str(messages[0].content)


def test_the_same_retrieval_passes_the_gate_for_noor(make_client: AppFactory):
    client = make_client(document_retrievers=lambda user, level: LeakyRetriever())
    answer = client.post("/api/chat", headers=as_user("noor"), json=QUESTION).json()
    assert "humblerook-costing" in [s["key"] for s in answer["sources"]]


def test_a_check_that_errors_drops_every_passage(make_client: AppFactory, llm: RecordingChatModel):
    client = make_client(check_tool=FailingCheckTool())
    answer = client.post("/api/chat", headers=as_user("noor"), json=QUESTION).json()
    assert answer == {"answer": REFUSAL, "refused": True, "sources": [], "context": []}
    assert llm.calls == []


def test_pdp_down_is_503_and_the_model_is_not_called(
    make_client: AppFactory, llm: RecordingChatModel
):
    client = make_client(pdp="http://127.0.0.1:9")
    response = client.post("/api/chat", headers=as_user("noor"), json=QUESTION)
    assert response.status_code == 503
    assert llm.calls == []
    assert client.get("/api/products", headers=as_user("noor")).status_code == 503


def test_a_pdp_that_never_answers_is_503_within_the_timeout(
    make_client: AppFactory, llm: RecordingChatModel, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setattr(access, "PDP_TIMEOUT_SECONDS", 1)
    # It accepts connections and nothing reads them.
    with socket.create_server(("127.0.0.1", 0)) as hung_pdp:
        client = make_client(pdp=f"http://127.0.0.1:{hung_pdp.getsockname()[1]}")
        started = time.monotonic()
        chat = client.post("/api/chat", headers=as_user("noor"), json=QUESTION)
        products = client.get("/api/products", headers=as_user("noor"))
    assert time.monotonic() - started < 10
    assert (chat.status_code, products.status_code) == (503, 503)
    assert llm.calls == []


def test_nothing_found_is_the_fixed_refusal_without_a_model_call(
    make_client: AppFactory, llm: RecordingChatModel, catalog: Catalog
):
    client = make_client(document_retrievers=lambda user, level: EmptyRetriever())
    services_of(client).chat._catalog = Catalog(
        products={}, documents=catalog.documents, personas=catalog.personas, assignments=()
    )
    answer = client.post("/api/chat", headers=as_user("sefa"), json=QUESTION).json()
    assert answer["answer"] == REFUSAL
    assert answer["refused"] is True
    assert llm.calls == []


def test_a_failing_model_is_502_naming_the_endpoint(make_client: AppFactory):
    class Broken(RecordingChatModel):
        def _generate(self, *args: Any, **kwargs: Any) -> Any:
            raise ConnectionError("refused")

    client = make_client(llm=Broken())
    response = client.post("/api/chat", headers=as_user("noor"), json=QUESTION)
    assert response.status_code == 502
    assert "http://model.invalid/v1" in response.json()["detail"]


def test_an_empty_question_is_422(client: TestClient):
    response = client.post("/api/chat", headers=as_user("noor"), json={"question": ""})
    assert response.status_code == 422
