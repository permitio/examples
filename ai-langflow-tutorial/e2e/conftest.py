"""Fixtures of the browser test: where Langflow runs, the test JWTs, and the browser error guard.

The stack runs in Docker Compose (see the README's Tests section). `APP_PORT` and
`COMPOSE_PROJECT_NAME` are read the way Compose reads them.
"""

import os
import re
import subprocess
from collections.abc import Iterator
from typing import Any

import pytest
from playwright.sync_api import BrowserContext, Page, Request, Response

VIEWPORT = {'width': 1440, 'height': 900}


@pytest.fixture(scope='session')
def base_url() -> str:
    return f'http://127.0.0.1:{os.environ.get("APP_PORT", "7860")}'


@pytest.fixture(scope='session')
def browser_context_args(browser_context_args: dict[str, Any]) -> dict[str, Any]:
    return {**browser_context_args, 'viewport': VIEWPORT, 'reduced_motion': 'reduce'}


class Tokens(dict[str, str]):
    """User key -> test JWT. Its repr names only the users, to keep tokens out of test reports."""

    def __repr__(self) -> str:
        return f'Tokens({sorted(self)})'


@pytest.fixture(scope='session')
def tokens() -> Tokens:
    """User key -> the test JWT that the stack's `jwks` service printed for that user."""
    project = os.environ.get('COMPOSE_PROJECT_NAME', 'ai-langflow-tutorial')
    container = f'{project}-jwks-1'
    result = subprocess.run(  # noqa: S603 (fixed arguments, no shell)
        ['docker', 'logs', container],  # noqa: S607 (docker from PATH, like Compose itself)
        capture_output=True,
        text=True,
        check=False,
    )
    if result.returncode != 0:
        pytest.fail(
            f'Could not read the test JWTs from {container}: {result.stderr.strip()}. Start the '
            'stack first, and set COMPOSE_PROJECT_NAME if it is not ai-langflow-tutorial.'
        )
    return Tokens(re.findall(r'^(user-\d+): (\S+)$', result.stdout, re.MULTILINE))


@pytest.fixture(autouse=True)
def stub_header_counters(context: BrowserContext) -> None:
    """Answers the GitHub and Discord calls behind Langflow's header counters with fixed numbers.

    Unauthenticated GitHub API calls are rate-limited per IP, which shared CI runners hit, and
    the 403 would fail the test for a reason that has nothing to do with this example.
    """
    context.route(
        'https://api.github.com/repos/langflow-ai/langflow',
        lambda route: route.fulfill(json={'stargazers_count': 0}),
    )
    context.route(
        'https://discord.com/api/**',
        lambda route: route.fulfill(json={'approximate_member_count': 0}),
    )


@pytest.fixture(autouse=True)
def browser_errors(page: Page, stub_header_counters: None) -> Iterator[list[str]]:
    """Fails the test on a console error, an uncaught page error or a failed request."""
    errors: list[str] = []

    def on_console(message: Any) -> None:
        if message.type == 'error':
            errors.append(f'console error: {message.text}')

    def on_request_failed(request: Request) -> None:
        # A navigation cancels the previous page's pending requests; that is not a failure.
        if request.failure != 'net::ERR_ABORTED':
            errors.append(f'request failed: {request.method} {request.url}: {request.failure}')

    def on_response(response: Response) -> None:
        if response.status >= 400:
            errors.append(f'HTTP {response.status}: {response.request.method} {response.url}')

    page.on('console', on_console)
    page.on('pageerror', lambda error: errors.append(f'page error: {error}'))
    page.on('requestfailed', on_request_failed)
    page.on('response', on_response)
    yield errors
    assert not errors, '\n'.join(errors)
