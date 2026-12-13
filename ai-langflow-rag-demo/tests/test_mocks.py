"""The browser test's mock PDP and mock Ollama, over HTTP."""

import json
import urllib.error
import urllib.request
from typing import Any

import pytest

from e2e import mock_ollama
from tests.conftest import API_KEY


def post(url: str, body: object, api_key: str | None = API_KEY) -> tuple[int, Any]:
    headers = {'Content-Type': 'application/json'}
    if api_key is not None:
        headers['Authorization'] = f'Bearer {api_key}'
    request = urllib.request.Request(url, json.dumps(body).encode(), headers)  # noqa: S310
    try:
        with urllib.request.urlopen(request) as response:  # noqa: S310
            return response.status, response.read().decode()
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()


def query(user: str, key: str, action: str = 'view') -> dict[str, Any]:
    return {'user': {'key': user}, 'action': action, 'resource': {'type': 'Diagnosis', 'key': key}}


def test_mock_pdp_answers_bulk_checks_from_the_decisions(pdp_url):
    checks = [query('olga@health.app', 'Virus'), query('olga@health.app', 'Diabetes')]

    status, body = post(f'{pdp_url}/allowed/bulk', checks)

    assert (status, json.loads(body)) == (200, {'allow': [{'allow': True}, {'allow': False}]})


def test_mock_pdp_answers_a_single_check(pdp_url):
    _, allowed = post(f'{pdp_url}/allowed', query('olga@health.app', 'Virus'))
    _, other_action = post(f'{pdp_url}/allowed', query('olga@health.app', 'Virus', 'create'))

    assert json.loads(allowed) == {'allow': True}
    assert json.loads(other_action) == {'allow': False}


@pytest.mark.parametrize('api_key', [None, 'wrong'])
def test_mock_pdp_rejects_a_missing_or_wrong_key(pdp_url, api_key):
    status, _ = post(f'{pdp_url}/allowed', query('olga@health.app', 'Virus'), api_key=api_key)

    assert status == 401


def test_mock_pdp_in_allow_all_mode_allows_everything(allow_all_pdp_url):
    _, body = post(f'{allow_all_pdp_url}/allowed', query('nobody@health.app', 'Diabetes'))

    assert json.loads(body) == {'allow': True}


def test_mock_pdp_has_no_other_routes(pdp_url):
    assert post(f'{pdp_url}/user-permissions', {})[0] == 404


def test_mock_ollama_embeds_each_input_as_a_unit_vector(ollama_url):
    _, body = post(f'{ollama_url}/api/embed', {'model': 'm', 'input': ['flu virus', '']})

    embeddings = json.loads(body)['embeddings']
    assert len(embeddings) == 2
    for vector in embeddings:
        assert len(vector) == mock_ollama.DIMENSIONS
        assert sum(v * v for v in vector) == pytest.approx(1.0)


def test_mock_ollama_embeddings_of_shared_words_are_closer():
    flu, fever, sugar = (mock_ollama.embed(t) for t in ('flu fever', 'high fever', 'sugar test'))

    def dot(a: list[float], b: list[float]) -> float:
        return sum(x * y for x, y in zip(a, b, strict=True))

    assert dot(flu, fever) > dot(flu, sugar)


def test_mock_ollama_chat_streams_the_context_lines(ollama_url):
    prompt = '- Seasonal Migraine\n- Flu virus\n\n---\nQuestion: list them'
    body = {'model': 'm', 'messages': [{'role': 'user', 'content': prompt}], 'stream': True}

    _, text = post(f'{ollama_url}/api/chat', body)

    lines = [json.loads(line) for line in text.splitlines()]
    assert (
        lines[0]['message']['content'] == 'The diagnoses you may see: Seasonal Migraine; Flu virus.'
    )
    assert lines[-1]['done'] is True


def test_mock_ollama_chat_without_context_says_so(ollama_url):
    body = {'model': 'm', 'messages': [{'role': 'user', 'content': '\n---\nQ'}], 'stream': False}

    _, text = post(f'{ollama_url}/api/chat', body)

    assert json.loads(text)['message']['content'] == mock_ollama.NO_CONTEXT_ANSWER
