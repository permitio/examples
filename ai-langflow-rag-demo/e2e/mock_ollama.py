"""A stand-in for Ollama, for the browser test only (`e2e/compose.yml`).

CI cannot download a 3.5 GB Ollama image and run a model on every push, and a model's wording
changes between runs. This server answers the four Ollama endpoints the flows use, with no model:

- `/api/embed`: a word-count vector, so texts that share words are close.
- `/api/chat`: lists the `- ` lines of the prompt's context, the diagnoses Permit let through.
- `/api/tags` and `/api/show`: the two models, so Langflow's model fields stay valid.

It uses only the standard library, so it runs in a plain Python image.

    python e2e/mock_ollama.py [port]
"""

import hashlib
import json
import math
import re
import sys
from datetime import UTC, datetime
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

DEFAULT_PORT = 11434
DIMENSIONS = 384
MODELS = ('all-minilm:22m', 'qwen2.5:1.5b')
_WORD = re.compile(r'[a-z0-9]+')
NO_CONTEXT_ANSWER = 'None of the diagnoses you may see answer that.'


def embed(text: str) -> list[float]:
    """A unit vector that counts each word into one of `DIMENSIONS` buckets."""
    vector = [0.0] * DIMENSIONS
    for word in _WORD.findall(text.lower()):
        digest = hashlib.blake2b(word.encode(), digest_size=8).digest()
        vector[int.from_bytes(digest) % DIMENSIONS] += 1.0
    norm = math.sqrt(sum(value * value for value in vector))
    if norm == 0:
        vector[0] = 1.0
        return vector
    return [value / norm for value in vector]


def answer(messages: list[dict[str, Any]]) -> str:
    """The context lines of the last user message's prompt, as one sentence."""
    prompt = next((m['content'] for m in reversed(messages) if m.get('role') == 'user'), '')
    context = prompt.split('\n---\n', 1)[0]
    diagnoses = [line[2:].strip() for line in context.splitlines() if line.startswith('- ')]
    if not diagnoses:
        return NO_CONTEXT_ANSWER
    return 'The diagnoses you may see: ' + '; '.join(diagnoses) + '.'


def _now() -> str:
    return datetime.now(UTC).isoformat()


class MockOllamaHandler(BaseHTTPRequestHandler):
    """Answers the Ollama endpoints the flows call."""

    def _send_json(self, status: HTTPStatus, body: object) -> None:
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _send_ndjson(self, lines: list[dict[str, Any]]) -> None:
        data = b''.join(json.dumps(line).encode() + b'\n' for line in lines)
        self.send_response(HTTPStatus.OK)
        self.send_header('Content-Type', 'application/x-ndjson')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self) -> None:
        """The version and the model list."""
        if self.path in {'/', '/api/version'}:
            self._send_json(HTTPStatus.OK, {'version': 'mock'})
        elif self.path == '/api/tags':
            self._send_json(HTTPStatus.OK, {'models': [{'name': m, 'model': m} for m in MODELS]})
        else:
            self._send_json(HTTPStatus.NOT_FOUND, {'error': f'no route {self.path}'})

    def do_POST(self) -> None:
        """A model's details, embeddings, or a chat answer."""
        length = int(self.headers.get('Content-Length') or 0)
        body = json.loads(self.rfile.read(length) or b'{}')
        model = body.get('model', '')
        if self.path == '/api/show':
            capability = 'embedding' if model == MODELS[0] else 'completion'
            self._send_json(HTTPStatus.OK, {'capabilities': [capability]})
        elif self.path == '/api/embed':
            texts = body.get('input', [])
            texts = [texts] if isinstance(texts, str) else texts
            self._send_json(
                HTTPStatus.OK, {'model': model, 'embeddings': [embed(t) for t in texts]}
            )
        elif self.path == '/api/chat':
            text = answer(body.get('messages', []))
            message = {'role': 'assistant', 'content': text}
            done = {'model': model, 'created_at': _now(), 'done': True, 'done_reason': 'stop'}
            if body.get('stream', True):
                first = {'model': model, 'created_at': _now(), 'message': message, 'done': False}
                end = {**done, 'message': {'role': 'assistant', 'content': ''}}
                self._send_ndjson([first, end])
            else:
                self._send_json(HTTPStatus.OK, {**done, 'message': message})
        else:
            self._send_json(HTTPStatus.NOT_FOUND, {'error': f'no route {self.path}'})

    def log_message(self, format: str, *args: object) -> None:
        """Log each request to stderr, as the container's log."""
        print(f'mock Ollama: {format % args}', file=sys.stderr)


def main(argv: list[str]) -> int:
    """Serve until stopped."""
    port = int(argv[1]) if len(argv) > 1 else DEFAULT_PORT
    # All interfaces: it runs in a container, and the other services reach it as ollama:11434.
    server = ThreadingHTTPServer(('0.0.0.0', port), MockOllamaHandler)  # noqa: S104
    print(f'mock Ollama listening on port {port}', file=sys.stderr)
    server.serve_forever()
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
