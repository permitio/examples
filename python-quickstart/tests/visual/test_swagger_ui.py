"""Browser smoke test of the app's one page, the Swagger UI at `/docs`, as each demo user.

Each test signs in through the page (`POST /auth/signin`, then Authorize), runs the routes with
Try it out and Execute, and checks the status and message the page shows against the policy: the
API is the app's UI, so a gated control is a route that answers 403. A test fails on a browser
console error, a failed request, or an error response other than the 403s it expects.

Skipped unless `LIVE_APP_URL` points at a stack that setup has finished for: CI's, with the mock
PDP (`compose.ci.yml`), or one against a real Permit environment. See README.md, "Checks".
"""

import json
import os
import re
import uuid
from collections.abc import Iterator
from typing import Any

import httpx
import pytest
from playwright.sync_api import ConsoleMessage, Locator, Page, Request, Response, expect

LIVE_APP_URL = os.environ.get("LIVE_APP_URL", "")
PASSWORD = "permit-demo"
READER = "reader@example.com"
CREATOR = "creator@example.com"
MANAGER = "manager@example.com"
DEMO_DESIGN = "Landing page"
TITLE = "Permit Python quickstart: designs and comments"

# Every route the page lists, by tag: Swagger UI's element id is `operations-<tag>-<operationId>`.
OPERATIONS = {
    "auth": ["sign_up_auth_signup_post", "sign_in_auth_signin_post"],
    "designs": [
        "list_designs_designs_get",
        "create_design_designs_post",
        "get_design_designs__design_id__get",
        "edit_design_designs__design_id__patch",
        "delete_design_designs__design_id__delete",
        "list_comments_designs__design_id__comments_get",
        "create_comment_designs__design_id__comments_post",
    ],
    "comments": [
        "edit_comment_comments__comment_id__patch",
        "delete_comment_comments__comment_id__delete",
    ],
    "meta": ["root__get"],
}

pytestmark = pytest.mark.skipif(not LIVE_APP_URL, reason="set LIVE_APP_URL to run against a stack")


# Replaces pytest-playwright's own `base_url` fixture, which pytest 9.2 warns about (an instance
# method as a session fixture), and the warning fails the run (`filterwarnings = error`).
@pytest.fixture(scope="session")
def base_url() -> str:
    return LIVE_APP_URL


@pytest.fixture(scope="session")
def browser_context_args(browser_context_args: dict[str, Any]) -> dict[str, Any]:
    return {
        **browser_context_args,
        "viewport": {"width": 1440, "height": 900},
        "reduced_motion": "reduce",
    }


class Problems:
    """What went wrong in the browser that no assertion looks at."""

    def __init__(self, page: Page) -> None:
        self.found: list[str] = []
        page.on("console", self._console)
        page.on("pageerror", lambda error: self.found.append(f"page error: {error}"))
        page.on("requestfailed", self._request_failed)
        page.on("response", self._response)

    def _console(self, message: ConsoleMessage) -> None:
        # Chromium logs every 4xx a page's fetch gets; the 403s are the denials under test.
        if message.type == "error" and "status of 403" not in message.text:
            self.found.append(f"console error: {message.text}")

    def _request_failed(self, request: Request) -> None:
        self.found.append(f"request failed: {request.method} {request.url} {request.failure}")

    def _response(self, response: Response) -> None:
        if response.status >= 400 and response.status != 403:
            self.found.append(f"{response.status}: {response.request.method} {response.url}")


class SwaggerUi:
    """The Swagger UI page, driven as a user would: expand, Try it out, fill, Execute."""

    def __init__(self, page: Page) -> None:
        self.page = page

    def open(self) -> None:
        self.page.goto("/docs")
        expect(self.page).to_have_title(re.compile("Swagger UI"))
        expect(self.page.get_by_role("heading", name=TITLE)).to_be_visible()

    def operation(self, tag: str, operation_id: str) -> Locator:
        return self.page.locator(f"#operations-{tag}-{operation_id}")

    def execute(
        self,
        tag: str,
        operation_id: str,
        params: dict[str, int] | None = None,
        body: dict[str, Any] | None = None,
    ) -> tuple[int, Any]:
        """Runs one route from the page. Returns the status and body the page shows."""
        op = self.operation(tag, operation_id)
        if "is-open" not in (op.get_attribute("class") or ""):
            op.locator(".opblock-summary").click()
        toggle = op.locator(".try-out__btn").first
        expect(toggle).to_be_visible()
        if toggle.inner_text() == "Try it out":
            toggle.click()
            expect(toggle).to_have_text("Cancel")
        responses = op.locator(".live-responses-table")
        if responses.count():
            op.get_by_role("button", name="Clear").click()
            expect(responses).to_have_count(0)
        for name, value in (params or {}).items():
            op.locator(f'input[placeholder="{name}"]').fill(str(value))
        if body is not None:
            op.locator("textarea.body-param__text").fill(json.dumps(body))
        with self.page.expect_response(lambda r: r.request.resource_type == "fetch") as answer:
            op.get_by_role("button", name="Execute").click()
        status = answer.value.status
        shown = op.locator(".live-responses-table .response").first
        expect(shown.locator(".response-col_status")).to_have_text(str(status))
        body_shown = shown.locator(".highlight-code pre")
        result = json.loads(body_shown.inner_text()) if body_shown.count() else None
        return status, result

    def sign_in(self, email: str) -> None:
        status, token = self.execute(
            "auth", "sign_in_auth_signin_post", body={"email": email, "password": PASSWORD}
        )
        assert status == 200, token
        self.page.locator(".auth-wrapper .btn.authorize").click()
        modal = self.page.locator(".modal-ux")
        modal.locator("#auth-bearer-value").fill(token["access_token"])
        modal.get_by_role("button", name="Apply credentials").click()
        modal.get_by_role("button", name="Close").click()
        expect(self.page.locator(".auth-wrapper .btn.authorize.locked")).to_be_visible()

    def expect_denied(self, status: int, result: Any, email: str, action: str, kind: str) -> None:
        assert status == 403, result
        detail = f"Permit denied {email} the action '{action}' on this {kind}"
        assert result == {"detail": detail}


@pytest.fixture
def ui(page: Page) -> Iterator[SwaggerUi]:
    problems = Problems(page)
    swagger = SwaggerUi(page)
    swagger.open()
    yield swagger
    assert problems.found == []


@pytest.fixture(scope="module")
def api() -> Iterator[httpx.Client]:
    """Arranges data as another user, outside the page: their designs and comments."""
    with httpx.Client(base_url=LIVE_APP_URL, timeout=30) as client:
        yield client


def as_user(api: httpx.Client, email: str) -> dict[str, str]:
    response = api.post("/auth/signin", json={"email": email, "password": PASSWORD})
    assert response.status_code == 200, response.text
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


def design_by(api: httpx.Client, email: str) -> int:
    title = f"Visual {uuid.uuid4().hex[:8]}"
    response = api.post("/designs", headers=as_user(api, email), json={"title": title})
    assert response.status_code == 201, response.text
    return response.json()["id"]


def comment_by(api: httpx.Client, email: str, design_id: int) -> int:
    response = api.post(
        f"/designs/{design_id}/comments", headers=as_user(api, email), json={"content": "Hi"}
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def demo_design(ui: SwaggerUi) -> int:
    status, designs = ui.execute("designs", "list_designs_designs_get")
    assert status == 200, designs
    return next(design["id"] for design in designs if design["title"] == DEMO_DESIGN)


def test_the_page_lists_every_route_and_locks_the_checked_ones(ui: SwaggerUi) -> None:
    for tag, operation_ids in OPERATIONS.items():
        expect(ui.page.locator(f"#operations-tag-{tag}")).to_be_visible()
        for operation_id in operation_ids:
            expect(ui.operation(tag, operation_id)).to_be_visible()
    for operation_id in OPERATIONS["designs"] + OPERATIONS["comments"]:
        lock = ui.page.locator(f'[id$="-{operation_id}"] .authorization__btn')
        expect(lock).to_be_visible()
    for operation_id in OPERATIONS["auth"] + OPERATIONS["meta"]:
        expect(ui.page.locator(f'[id$="-{operation_id}"] .authorization__btn')).to_have_count(0)


def test_reader_reads_and_comments_but_may_not_change_designs(ui: SwaggerUi) -> None:
    ui.sign_in(READER)
    landing = demo_design(ui)

    status, result = ui.execute("designs", "create_design_designs_post", body={"title": "Nope"})
    ui.expect_denied(status, result, READER, "create", "design")
    edit = ("designs", "edit_design_designs__design_id__patch")
    status, result = ui.execute(*edit, {"design_id": landing}, {"title": DEMO_DESIGN})
    ui.expect_denied(status, result, READER, "edit", "design")
    delete = ("designs", "delete_design_designs__design_id__delete")
    status, result = ui.execute(*delete, {"design_id": landing})
    ui.expect_denied(status, result, READER, "delete", "design")

    comments = ("designs", "list_comments_designs__design_id__comments_get")
    status, result = ui.execute(*comments, {"design_id": landing})
    assert status == 200, result
    assert READER in {comment["author_email"] for comment in result}

    add = ("designs", "create_comment_designs__design_id__comments_post")
    status, own = ui.execute(*add, {"design_id": landing}, {"content": "From the browser"})
    assert status == 201, own
    patch = ("comments", "edit_comment_comments__comment_id__patch")
    status, result = ui.execute(*patch, {"comment_id": own["id"]}, {"content": "Edited"})
    assert (status, result["content"]) == (200, "Edited")
    remove = ("comments", "delete_comment_comments__comment_id__delete")
    assert ui.execute(*remove, {"comment_id": own["id"]})[0] == 204


def test_creator_changes_own_designs_and_moderates_their_comments(
    ui: SwaggerUi, api: httpx.Client
) -> None:
    managers = design_by(api, MANAGER)
    ui.sign_in(CREATOR)
    demo_design(ui)

    status, own = ui.execute("designs", "create_design_designs_post", body={"title": "Checkout"})
    assert status == 201, own
    assert own["creator_email"] == CREATOR
    edit = ("designs", "edit_design_designs__design_id__patch")
    status, result = ui.execute(*edit, {"design_id": own["id"]}, {"title": "Checkout v2"})
    assert (status, result["title"]) == (200, "Checkout v2")
    status, result = ui.execute(*edit, {"design_id": managers}, {"title": "Mine now"})
    ui.expect_denied(status, result, CREATOR, "edit", "design")
    delete = ("designs", "delete_design_designs__design_id__delete")
    status, result = ui.execute(*delete, {"design_id": managers})
    ui.expect_denied(status, result, CREATOR, "delete", "design")

    readers = comment_by(api, READER, own["id"])
    patch = ("comments", "edit_comment_comments__comment_id__patch")
    status, result = ui.execute(*patch, {"comment_id": readers}, {"content": "Rewritten"})
    ui.expect_denied(status, result, CREATOR, "edit", "comment")
    remove = ("comments", "delete_comment_comments__comment_id__delete")
    assert ui.execute(*remove, {"comment_id": readers})[0] == 204

    on_managers = comment_by(api, READER, managers)
    status, result = ui.execute(*remove, {"comment_id": on_managers})
    ui.expect_denied(status, result, CREATOR, "delete", "comment")
    assert ui.execute(*delete, {"design_id": own["id"]})[0] == 204


def test_manager_changes_any_design_and_comment(ui: SwaggerUi, api: httpx.Client) -> None:
    creators = design_by(api, CREATOR)
    readers = comment_by(api, READER, creators)
    ui.sign_in(MANAGER)
    demo_design(ui)

    edit = ("designs", "edit_design_designs__design_id__patch")
    status, result = ui.execute(*edit, {"design_id": creators}, {"title": "Managed"})
    assert (status, result["title"]) == (200, "Managed")
    patch = ("comments", "edit_comment_comments__comment_id__patch")
    status, result = ui.execute(*patch, {"comment_id": readers}, {"content": "Moderated"})
    assert (status, result["content"]) == (200, "Moderated")
    remove = ("comments", "delete_comment_comments__comment_id__delete")
    assert ui.execute(*remove, {"comment_id": readers})[0] == 204
    delete = ("designs", "delete_design_designs__design_id__delete")
    assert ui.execute(*delete, {"design_id": creators})[0] == 204
