"""The Compose files agree with the flows on models, addresses and global variables."""

from pathlib import Path

from e2e import mock_ollama
from example import flows

ROOT = Path(__file__).resolve().parent.parent
COMPOSE = (ROOT / 'docker-compose.yml').read_text(encoding='utf-8')


def test_compose_pulls_the_models_the_flows_use():
    assert f'ollama pull {flows.EMBEDDING_MODEL} && ollama pull {flows.CHAT_MODEL}' in COMPOSE


def test_the_mock_ollama_lists_the_models_the_flows_use():
    assert set(mock_ollama.MODELS) == {flows.EMBEDDING_MODEL, flows.CHAT_MODEL}


def test_langflow_gets_the_global_variables_the_flows_name():
    names = f'{flows.PERMIT_API_KEY_VARIABLE},{flows.PGVECTOR_URL_VARIABLE}'

    assert f'LANGFLOW_VARIABLES_TO_GET_FROM_ENVIRONMENT: {names}' in COMPOSE


def test_the_flows_use_the_compose_service_names():
    assert flows.COMPOSE_PDP_URL == 'http://pdp:7000'
    assert flows.COMPOSE_OLLAMA_URL == 'http://ollama:11434'
    assert 'LANGFLOW_SSRF_ALLOWED_HOSTS: ollama,pgvector' in COMPOSE
