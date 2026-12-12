import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from e2e.mock_ollama import MockOllamaHandler
from e2e.mock_pdp import load_allowed, make_handler

API_KEY = 'test-environment-key'


def _serve(handler: type[BaseHTTPRequestHandler]) -> Iterator[str]:
    server = ThreadingHTTPServer(('127.0.0.1', 0), handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield f'http://127.0.0.1:{server.server_address[1]}'
    server.shutdown()
    server.server_close()
    thread.join()


@pytest.fixture
def pdp_url() -> Iterator[str]:
    """The mock PDP of the browser test, answering what example/policy.py allows."""
    yield from _serve(make_handler(load_allowed(), API_KEY))


@pytest.fixture
def allow_all_pdp_url() -> Iterator[str]:
    """The mock PDP in its allow-everything mode."""
    yield from _serve(make_handler(load_allowed(), API_KEY, allow_all=True))


@pytest.fixture
def ollama_url() -> Iterator[str]:
    yield from _serve(MockOllamaHandler)


@pytest.fixture
def unused_url() -> str:
    """A URL nothing listens on."""
    server = ThreadingHTTPServer(('127.0.0.1', 0), BaseHTTPRequestHandler)
    port = server.server_address[1]
    server.server_close()
    return f'http://127.0.0.1:{port}'
