import time
from collections.abc import Iterator
from typing import Any, cast

import httpx2
import openai
import pytest
from fastapi.testclient import TestClient
from langchain_core.language_models import BaseChatModel
from langchain_core.language_models.fake_chat_models import FakeListChatModel
from permit.exceptions import PermitConnectionError
from pymongo import MongoClient
from pymongo.errors import ServerSelectionTimeoutError

from app.config import get_settings
from app.main import Services, app, create_services
from app.rag import NO_INFORMATION, NO_LLM, NOT_ALLOWED
from tests.fakes import BUDGET, PLAN, FakePermit, FakeStore, as_permit, as_store


class FakeMongo:
    def __init__(self) -> None:
        self.error: Exception | None = None
        self.admin = self

    def command(self, name: str) -> dict[str, Any]:
        if self.error is not None:
            raise self.error
        return {"ok": 1}


class Harness:
    def __init__(self) -> None:
        self.permit = FakePermit(
            {"user_finance_1": [BUDGET.document_id], "user_marketing_1": [PLAN.document_id]}
        )
        self.store = FakeStore()
        self.store.upsert(BUDGET)
        self.store.upsert(PLAN)
        self.mongo = FakeMongo()
        self.services = Services(
            permit=as_permit(self.permit),
            mongo=cast("MongoClient[dict[str, Any]]", self.mongo),
            store=as_store(self.store),
            llm=None,
        )
        self.client = TestClient(app)

    def use_llm(self, *answers: str) -> None:
        self.services.llm = cast("BaseChatModel", FakeListChatModel(responses=list(answers)))

    def ask(self, user_id: str, query: str = "Tell me about the 2024 budget") -> httpx2.Response:
        return self.client.post("/query", json={"query": query, "user_id": user_id})


@pytest.fixture
def harness() -> Iterator[Harness]:
    test = Harness()
    app.state.services = test.services
    yield test
    del app.state.services


def test_search_only_covers_documents_the_user_may_read(harness: Harness):
    response = harness.ask("user_finance_1")
    assert response.status_code == 200
    body = response.json()
    assert body["answer"] == NO_LLM
    assert [s["document_id"] for s in body["sources"]] == [BUDGET.document_id]
    assert body["allowed_document_ids"] == [BUDGET.document_id]
    assert harness.store.searches == [("Tell me about the 2024 budget", [BUDGET.document_id], 4)]


def test_other_department_never_sees_the_budget(harness: Harness):
    body = harness.ask("user_marketing_1").json()
    assert [s["document_id"] for s in body["sources"]] == [PLAN.document_id]
    assert "Revenue" not in str(body)


def test_user_without_permissions_gets_nothing_and_no_search_runs(harness: Harness):
    body = harness.ask("user_unknown").json()
    assert body == {"answer": NOT_ALLOWED, "sources": [], "allowed_document_ids": []}
    assert harness.store.searches == []


def test_llm_answers_from_the_permitted_documents(harness: Harness):
    harness.use_llm("Revenue grows 22%.")
    body = harness.ask("user_finance_1").json()
    assert body["answer"] == "Revenue grows 22%."
    assert body["sources"][0]["snippet"] == BUDGET.content


def test_llm_finding_nothing_relevant_lists_the_allowed_documents(harness: Harness):
    harness.use_llm(NO_INFORMATION)
    body = harness.ask("user_marketing_1").json()
    assert body["sources"] == []
    assert body["answer"].startswith("No documents match your query due to permission restrictions")
    assert PLAN.document_id in body["answer"]


@pytest.mark.parametrize(
    "payload",
    [
        {"query": "", "user_id": "user_finance_1"},
        {"query": "x", "user_id": ""},
        {"query": "x", "user_id": "user finance"},
        {"query": "x" * 2001, "user_id": "user_finance_1"},
        {"user_id": "user_finance_1"},
    ],
)
def test_invalid_requests_are_rejected(harness: Harness, payload: dict[str, Any]):
    assert harness.client.post("/query", json=payload).status_code == 422
    assert harness.permit.permission_calls == []


def test_pdp_down_is_503_and_nothing_is_retrieved(harness: Harness):
    harness.permit.pdp_error = PermitConnectionError("connection refused")
    response = harness.ask("user_finance_1")
    assert response.status_code == 503
    assert "PDP could not be reached" in response.json()["detail"]
    assert harness.store.searches == []


def test_pdp_timeout_is_503(harness: Harness):
    harness.permit.pdp_error = TimeoutError()
    assert harness.ask("user_finance_1").status_code == 503


def test_mongodb_failure_is_503(harness: Harness):
    harness.store.search_error = ServerSelectionTimeoutError("no servers")
    response = harness.ask("user_finance_1")
    assert response.status_code == 503
    assert "MongoDB" in response.json()["detail"]


def test_openai_failure_is_502(harness: Harness):
    request = httpx2.Request("POST", "https://api.openai.com/v1/embeddings")
    harness.store.search_error = openai.APIConnectionError(request=request)
    response = harness.ask("user_finance_1")
    assert response.status_code == 502
    assert response.json()["detail"].startswith("OpenAI failed the request")


def test_openai_error_message_is_not_returned(harness: Harness):
    request = httpx2.Request("POST", "https://api.openai.com/v1/embeddings")
    response_401 = httpx2.Response(401, request=request)
    message = "Incorrect API key provided: sk-proj-****abcd."
    harness.store.search_error = openai.AuthenticationError(
        message, response=response_401, body=None
    )
    response = harness.ask("user_finance_1")
    assert response.status_code == 502
    assert "sk-proj" not in response.json()["detail"]
    assert "AuthenticationError" in response.json()["detail"]


def test_user_permissions_passes_the_pdp_answer_through(harness: Harness):
    response = harness.client.post(
        "/user-permissions", json={"user_id": "user_finance_1", "resource_types": ["document"]}
    )
    assert response.status_code == 200
    assert response.json() == {
        "permissions": {f"document:{BUDGET.document_id}": {"permissions": ["document:read"]}}
    }
    assert harness.permit.permission_calls == [("user_finance_1", ["document"])]


def test_user_permissions_pdp_down_is_503(harness: Harness):
    harness.permit.pdp_error = PermitConnectionError("connection refused")
    response = harness.client.post("/user-permissions", json={"user_id": "user_finance_1"})
    assert response.status_code == 503


def test_health_ok(harness: Harness):
    assert harness.client.get("/health").json() == {
        "status": "ok",
        "mongodb": True,
        "permit": True,
    }


def test_health_reports_each_dependency(harness: Harness):
    harness.mongo.error = ServerSelectionTimeoutError("no servers")
    harness.permit.pdp_error = PermitConnectionError("connection refused")
    assert harness.client.get("/health").json() == {
        "status": "degraded",
        "mongodb": False,
        "permit": False,
    }


def test_unreachable_mongodb_fails_within_seconds(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("PERMIT_API_KEY", "permit_key_test")
    monkeypatch.setenv("PERMIT_PDP_URL", "http://127.0.0.1:9")
    monkeypatch.setenv("MONGODB_URI", "mongodb://127.0.0.1:9/?directConnection=true")
    monkeypatch.setenv("OPENAI_API_KEY", "")
    get_settings.cache_clear()
    services = create_services()
    app.state.services = services
    try:
        started = time.monotonic()
        body = TestClient(app).get("/health").json()
        elapsed = time.monotonic() - started
    finally:
        del app.state.services
        services.mongo.close()
        get_settings.cache_clear()
    assert body == {"status": "degraded", "mongodb": False, "permit": False}
    assert elapsed < 10
