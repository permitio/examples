"""Browser smoke test of the app's one page, the Swagger UI at `/docs`.

The test authorizes as each user from the post (the bearer token is the email), runs
`POST /tasks` with Try it out and Execute, and checks the status and body the page shows: the
admin creates the task, the user gets the 403. It fails on a browser console error, a failed
request, or an error response other than the 403 it expects.

Skipped unless `LIVE_APP_URL` points at a running stack: CI's, with the mock PDP
(`compose.ci.yml`), or one against a real Permit environment. See README.md, "Checks".
"""

import json
import os
import re
from collections.abc import Iterator
from typing import Any

import pytest
from playwright.sync_api import ConsoleMessage, Locator, Page, Request, Response, expect

LIVE_APP_URL = os.environ.get("LIVE_APP_URL", "")
TITLE = "Permit FastAPI authorization: tasks"
OPERATIONS = [
    "get_tasks_tasks_get",
    "create_task_tasks_post",
    "get_task_tasks__task_id__get",
    "update_task_tasks__task_id__put",
    "delete_task_tasks__task_id__delete",
]
LOCKED = {"create_task_tasks_post", "update_task_tasks__task_id__put"}
LOCKED |= {"delete_task_tasks__task_id__delete"}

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
        # Chromium logs every 4xx a page's fetch gets; the 403 is the denial under test.
        if message.type == "error" and "status of 403" not in message.text:
            self.found.append(f"console error: {message.text}")

    def _request_failed(self, request: Request) -> None:
        self.found.append(f"request failed: {request.method} {request.url} {request.failure}")

    def _response(self, response: Response) -> None:
        if response.status >= 400 and response.status != 403:
            self.found.append(f"{response.status}: {response.request.method} {response.url}")


class SwaggerUi:
    """The Swagger UI page, driven as a user would: authorize, expand, Try it out, Execute."""

    def __init__(self, page: Page) -> None:
        self.page = page

    def open(self) -> None:
        self.page.goto("/docs")
        expect(self.page).to_have_title(re.compile("Swagger UI"))
        expect(self.page.get_by_role("heading", name=TITLE)).to_be_visible()

    def operation(self, operation_id: str) -> Locator:
        return self.page.locator(f"#operations-default-{operation_id}")

    def authorize(self, token: str) -> None:
        self.page.locator(".auth-wrapper .btn.authorize").click()
        modal = self.page.locator(".modal-ux")
        logout = modal.locator("button", has_text="Logout")
        if logout.count():
            logout.click()
        modal.locator("#auth-bearer-value").fill(token)
        modal.get_by_role("button", name="Apply credentials").click()
        modal.get_by_role("button", name="Close").click()
        expect(self.page.locator(".auth-wrapper .btn.authorize.locked")).to_be_visible()

    def execute(self, operation_id: str, body: dict[str, Any]) -> tuple[int, Any]:
        """Runs one route from the page. Returns the status and body the page shows."""
        op = self.operation(operation_id)
        if "is-open" not in (op.get_attribute("class") or ""):
            op.locator(".opblock-summary").click()
        toggle = op.locator(".try-out__btn").first
        if toggle.inner_text() == "Try it out":
            toggle.click()
            expect(toggle).to_have_text("Cancel")
        responses = op.locator(".live-responses-table")
        if responses.count():
            op.get_by_role("button", name="Clear").click()
            expect(responses).to_have_count(0)
        op.locator("textarea.body-param__text").fill(json.dumps(body))
        with self.page.expect_response(lambda r: r.request.resource_type == "fetch") as answer:
            op.get_by_role("button", name="Execute").click()
        status = answer.value.status
        shown = op.locator(".live-responses-table .response").first
        expect(shown.locator(".response-col_status")).to_have_text(str(status))
        return status, json.loads(shown.locator(".highlight-code pre").inner_text())


@pytest.fixture
def ui(page: Page) -> Iterator[SwaggerUi]:
    problems = Problems(page)
    swagger = SwaggerUi(page)
    swagger.open()
    yield swagger
    assert problems.found == []


def test_the_page_lists_every_route_and_locks_the_ones_that_need_a_token(ui: SwaggerUi) -> None:
    for operation_id in OPERATIONS:
        expect(ui.operation(operation_id)).to_be_visible()
        lock = ui.operation(operation_id).locator(".authorization__btn")
        expect(lock).to_have_count(1 if operation_id in LOCKED else 0)


def test_the_admin_creates_a_task_and_the_user_is_denied(ui: SwaggerUi) -> None:
    body = {"title": "From the browser", "checked": False}

    ui.authorize("user@permit-todo.app")
    assert ui.execute("create_task_tasks_post", body) == (403, {"detail": "Not authorized"})

    ui.authorize("admin@permit-todo.app")
    status, task = ui.execute("create_task_tasks_post", body)
    assert status == 200, task
    assert (task["title"], task["owner"]) == ("From the browser", "admin@permit-todo.app")
