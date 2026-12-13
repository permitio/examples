"""A stand-in for an OpenAI-compatible model endpoint, for the browser test. Standard library only.

- `POST /v1/embeddings` returns deterministic vectors: each word of the text hashed into one of
  `DIMENSIONS` buckets, normalised. Texts that share words come out close.
- `POST /v1/chat/completions` keeps the request and answers with a fixed sentence.
- `GET /requests` returns the chat requests it kept, so a test can read the exact prompt the API
  sent; `DELETE /requests` forgets them.

Run: `python -I e2e/mock_llm.py [--port 11434]`.
"""

import argparse
import hashlib
import json
import logging
import math
import re
import sys
import threading
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

logger = logging.getLogger("mock_llm")

DIMENSIONS = 64
ANSWER = "This is the stand-in model's answer. It does not read the records."


def embed(text: str) -> list[float]:
    """A deterministic vector for `text`."""
    vector = [0.0] * DIMENSIONS
    for word in re.findall(r"[a-z0-9]+", text.lower()):
        bucket = int.from_bytes(hashlib.sha256(word.encode()).digest()[:4], "big") % DIMENSIONS
        vector[bucket] += 1.0
    norm = math.sqrt(sum(v * v for v in vector)) or 1.0
    return [v / norm for v in vector]


def embeddings_answer(body: dict[str, Any]) -> dict[str, Any]:
    """The `/v1/embeddings` answer for one request."""
    texts = body["input"] if isinstance(body["input"], list) else [body["input"]]
    data = [
        {"object": "embedding", "index": i, "embedding": embed(str(text))}
        for i, text in enumerate(texts)
    ]
    usage = {"prompt_tokens": 0, "total_tokens": 0}
    return {"object": "list", "model": body.get("model", ""), "data": data, "usage": usage}


def chat_answer(body: dict[str, Any]) -> dict[str, Any]:
    """The `/v1/chat/completions` answer: always the same sentence."""
    return {
        "id": "chatcmpl-stand-in",
        "object": "chat.completion",
        "created": 0,
        "model": body.get("model", ""),
        "choices": [
            {
                "index": 0,
                "message": {"role": "assistant", "content": ANSWER},
                "finish_reason": "stop",
            }
        ],
        "usage": {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0},
    }


class Handler(BaseHTTPRequestHandler):
    """The two OpenAI routes the API calls, and the kept requests."""

    requests: list[dict[str, Any]] = []  # noqa: RUF012 - shared by every request thread
    lock = threading.Lock()

    def do_GET(self) -> None:
        """Health and the kept chat requests."""
        if self.path == "/healthz":
            self._send(HTTPStatus.OK, {"status": "ok"})
        elif self.path == "/requests":
            with self.lock:
                self._send(HTTPStatus.OK, list(self.requests))
        else:
            self._send(HTTPStatus.NOT_FOUND, {"detail": f"mock LLM has no GET {self.path}"})

    def do_POST(self) -> None:
        """Embeddings and chat completions."""
        length = int(self.headers.get("Content-Length", "0"))
        body = json.loads(self.rfile.read(length) or b"{}")
        if self.path == "/v1/embeddings":
            self._send(HTTPStatus.OK, embeddings_answer(body))
        elif self.path == "/v1/chat/completions":
            with self.lock:
                self.requests.append(body)
            self._send(HTTPStatus.OK, chat_answer(body))
        else:
            self._send(HTTPStatus.NOT_FOUND, {"detail": f"mock LLM has no POST {self.path}"})

    def do_DELETE(self) -> None:
        """Forgets the kept chat requests."""
        if self.path == "/requests":
            with self.lock:
                self.requests.clear()
            self._send(HTTPStatus.OK, [])
        else:
            self._send(HTTPStatus.NOT_FOUND, {"detail": f"mock LLM has no DELETE {self.path}"})

    def _send(self, status: HTTPStatus, payload: object) -> None:
        data = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, format: str, *args: object) -> None:
        """Logs each request line (never a body)."""
        logger.info(format, *args)


def main() -> None:
    """Serves until stopped."""
    parser = argparse.ArgumentParser(description="An OpenAI-compatible stand-in")
    parser.add_argument("--port", type=int, default=11434)
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, stream=sys.stdout)
    server = ThreadingHTTPServer(("0.0.0.0", args.port), Handler)
    logger.info("mock LLM on port %d", args.port)
    server.serve_forever()


if __name__ == "__main__":
    main()
