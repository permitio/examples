import json
import time
import urllib.request
from collections.abc import Iterator
from typing import Any

import pytest
from playwright.sync_api import ConsoleMessage, Error, Page, Request, Response

HEALTH_WAIT_SECONDS = 60
# FastAPI's Swagger UI takes its favicon from fastapi.tiangolo.com; whether that answers says
# nothing about the example.
IGNORED_URLS = ("https://fastapi.tiangolo.com/img/favicon.png",)


@pytest.fixture(scope="session")
def base_url(pytestconfig: pytest.Config) -> str:
    """`--base-url`, the API's address. Replaces pytest-base-url's fixture, which pytest 9 warns
    about (and `filterwarnings = error` turns that into a failure)."""
    return pytestconfig.getoption("base_url") or "http://localhost:8000"


@pytest.fixture(scope="session")
def browser_context_args(browser_context_args: dict[str, Any]) -> dict[str, Any]:
    return {**browser_context_args, "viewport": {"width": 1440, "height": 900}}


@pytest.fixture(scope="session", autouse=True)
def stack_is_up(base_url: str) -> None:
    """Waits until /health says MongoDB and the PDP both answer."""
    deadline = time.monotonic() + HEALTH_WAIT_SECONDS
    last: object = None
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(f"{base_url}/health", timeout=5) as response:  # noqa: S310
                last = json.load(response)
            if last == {"status": "ok", "mongodb": True, "permit": True}:
                return
        except OSError as error:
            last = error
        time.sleep(1)
    pytest.fail(f"{base_url}/health is not ok after {HEALTH_WAIT_SECONDS}s: {last}")


@pytest.fixture(autouse=True)
def no_browser_errors(page: Page) -> Iterator[None]:
    """Fails the test on a console error, an uncaught page error or a failed request."""
    problems: list[str] = []

    def on_response(response: Response) -> None:
        if response.status >= 400 and response.url not in IGNORED_URLS:
            problems.append(f"HTTP {response.status} {response.request.method} {response.url}")

    def on_failed(request: Request) -> None:
        if request.url not in IGNORED_URLS:
            problems.append(f"failed {request.method} {request.url}: {request.failure}")

    def on_console(message: ConsoleMessage) -> None:
        if message.type == "error":
            problems.append(f"console: {message.text}")

    def on_page_error(error: Error) -> None:
        problems.append(f"page error: {error}")

    page.on("console", on_console)
    page.on("pageerror", on_page_error)
    page.on("response", on_response)
    page.on("requestfailed", on_failed)
    yield
    assert problems == []
