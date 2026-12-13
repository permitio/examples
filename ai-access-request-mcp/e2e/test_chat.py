"""Browser test: a child and a parent use the chat page, and Permit decides each tool call.

Run against a fresh stack (CI starts one): the flows change Permit's data, so a second run
finds the access already granted.
"""

from collections.abc import Iterator

import pytest
from playwright.sync_api import Browser, Page, expect

from e2e.chat import ask, ask_until, sign_in
from e2e.conftest import watch

PARENT_ONLY = ["list_access_requests", "approve_access_request", "approve_operation_approval"]


@pytest.fixture
def parent(browser: Browser, base_url: str) -> Iterator[Page]:
    """joe, a parent, signed in in a browser context of his own."""
    context = browser.new_context(viewport={"width": 1440, "height": 900})
    page = context.new_page()
    problems = watch(page)
    sign_in(page, base_url, "joe")
    yield page
    context.close()
    assert problems == []


def test_a_child_gets_only_the_child_tools(page: Page, base_url: str) -> None:
    sign_in(page, base_url, "henry")
    expect(page.locator("#who-role")).to_have_text("child")
    tools = page.locator("#tools li").all_inner_texts()
    assert "order_dish" in tools
    for name in PARENT_ONLY:
        assert name not in tools


def test_a_child_cannot_approve(page: Page, base_url: str) -> None:
    sign_in(page, base_url, "henry")
    answer = ask(page, "Approve rose's access request for Fancy French")
    assert answer.tools == []
    assert answer.text == "Only a parent can approve or deny requests."


def test_access_request_flow(page: Page, parent: Page, base_url: str) -> None:
    sign_in(page, base_url, "henry")
    denied = ask(page, "Show me the dishes at Fancy French")
    assert denied.tools == [("list_dishes", True)]
    assert "not permitted" in denied.text

    sent = ask(page, "Request access to Fancy French because it is my birthday")
    assert sent.tools == [("create_access_request", False)]

    listed = ask(parent, "Show the access requests for Fancy French")
    assert 'henry, for Fancy French: "it is my birthday"' in listed.text
    approved = ask(parent, "Approve henry's access request for Fancy French")
    assert approved.tools == [("list_access_requests", False), ("approve_access_request", False)]

    allowed = ask_until(page, "Show me the dishes at Fancy French", "Escargot")
    assert allowed.tools == [("list_dishes", False)]
    assert (
        allowed.text == "The dishes: Escargot ($15.99), Truffle Pasta ($18.49), Foie Gras ($19.99)."
    )


def test_operation_approval_covers_one_order(page: Page, parent: Page, base_url: str) -> None:
    sign_in(page, base_url, "henry")
    cheap = ask(page, "Order the Cheese Pizza from Pizza Palace")
    assert cheap.text == "Order placed: Cheese Pizza ($8.99)."

    too_dear = ask(page, "Order the Pepperoni Pizza from Pizza Palace")
    assert too_dear.tools == [("order_dish", True)]
    assert "request an approval" in too_dear.text

    ask(page, "Request approval for the Pepperoni Pizza at Pizza Palace because I did my homework")
    approved = ask(parent, "Approve henry's dish request")
    assert approved.tools[-1] == ("approve_operation_approval", False)

    ordered = ask_until(page, "Order the Pepperoni Pizza from Pizza Palace", "Order placed")
    assert ordered.text == "Order placed: Pepperoni Pizza ($10.99)."
    again = ask(page, "Order the Pepperoni Pizza from Pizza Palace")
    assert again.tools == [("order_dish", True)]


def test_a_parent_orders_any_dish(parent: Page) -> None:
    answer = ask(parent, "Order the Sushi Platter from Sushi World")
    assert answer.text == "Order placed: Sushi Platter ($22.99)."
