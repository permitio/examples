"""Browser smoke test: the Swagger UI, driven as a person would, for every demo persona.

The policy gives a `member` of a department `read` on that department's documents only. The
expectations below are that policy, written out; the PDP the stack runs (the mock in CI, the real
one locally) must agree with them.
"""

import json
from typing import Any

import pytest
from playwright.sync_api import Page, expect

ENGINEERING = ["api_design_546b025f", "architecture_93f97107"]
MARKETING = ["marketing_plan_f5230544", "product_roadmap_98e953e2"]
FINANCE = ["budget_2024_986f89f7", "revenue_forecast_dc52b11f"]
ALL_DOCUMENTS = ENGINEERING + MARKETING + FINANCE
BUDGET_QUESTION = "Tell me about the 2024 budget forecast"

# user key: (department, its documents, the question asked)
PERSONAS = {
    "user_engineering_1": ("engineering", ENGINEERING, "How is the API designed?"),
    "user_engineering_2": ("engineering", ENGINEERING, "Describe the system architecture"),
    "user_marketing_1": ("marketing", MARKETING, BUDGET_QUESTION),
    "user_finance_1": ("finance", FINANCE, BUDGET_QUESTION),
}
NOT_ALLOWED = "You are not allowed to read any documents."
TITLE = "Secure RAG with MongoDB and Permit.io"


def open_docs(page: Page, base_url: str) -> None:
    page.goto(f"{base_url}/docs")
    expect(page.get_by_role("heading", name=TITLE)).to_be_visible()


def execute(page: Page, operation_id: str, body: dict[str, Any]) -> dict[str, Any]:
    """Opens an operation, fills its body with "Try it out", executes it, returns the JSON shown."""
    block = page.locator(f"#operations-default-{operation_id}")
    block.locator(".opblock-summary").click()
    block.get_by_role("button", name="Try it out").click()
    block.locator("textarea.body-param__text").fill(json.dumps(body))
    block.get_by_role("button", name="Execute").click()
    live = block.locator(".live-responses-table tbody")
    expect(live.locator(".response-col_status")).to_have_text("200")
    shown = live.locator(".response-col_description .highlight-code pre").first
    expect(shown).to_be_visible()
    return json.loads(shown.inner_text())


def test_swagger_lists_the_three_routes(page: Page, base_url: str) -> None:
    open_docs(page, base_url)
    for operation_id, path in (
        ("health_health_get", "/health"),
        ("query_query_post", "/query"),
        ("user_permissions_user_permissions_post", "/user-permissions"),
    ):
        summary = page.locator(f"#operations-default-{operation_id} .opblock-summary-path")
        expect(summary).to_have_text(path)


def test_health_page_reports_mongodb_and_the_pdp(page: Page, base_url: str) -> None:
    response = page.goto(f"{base_url}/health")
    assert response is not None
    assert response.json() == {"status": "ok", "mongodb": True, "permit": True}
    expect(page.locator("body")).to_contain_text('"status":"ok"')


@pytest.mark.parametrize("user_id", sorted(PERSONAS))
def test_query_searches_only_the_departments_documents(
    page: Page, base_url: str, user_id: str
) -> None:
    department, documents, question = PERSONAS[user_id]
    open_docs(page, base_url)
    result = execute(page, "query_query_post", {"query": question, "user_id": user_id})

    assert result["allowed_document_ids"] == documents
    sources = [source["document_id"] for source in result["sources"]]
    assert sources, f"the search found nothing for {user_id}"
    assert set(sources) <= set(documents)
    assert {source["department"] for source in result["sources"]} == {department}
    rendered = page.locator("#operations-default-query_query_post .live-responses-table")
    for forbidden in sorted(set(ALL_DOCUMENTS) - set(documents)):
        expect(rendered).not_to_contain_text(forbidden)


def test_query_for_a_user_permit_does_not_know_searches_nothing(page: Page, base_url: str) -> None:
    open_docs(page, base_url)
    result = execute(page, "query_query_post", {"query": BUDGET_QUESTION, "user_id": "mallory"})
    assert result == {"answer": NOT_ALLOWED, "sources": [], "allowed_document_ids": []}


@pytest.mark.parametrize("user_id", sorted(PERSONAS))
def test_user_permissions_shows_membership_and_reader_roles(
    page: Page, base_url: str, user_id: str
) -> None:
    department, documents, _ = PERSONAS[user_id]
    open_docs(page, base_url)
    result = execute(page, "user_permissions_user_permissions_post", {"user_id": user_id})

    permissions = result["permissions"]
    expected = {f"department:{department}"} | {f"document:{key}" for key in documents}
    assert set(permissions) == expected
    assert permissions[f"department:{department}"]["roles"] == ["member"]
    for key in documents:
        assert permissions[f"document:{key}"]["permissions"] == ["document:read"]
        assert permissions[f"document:{key}"]["roles"] == ["reader"]
