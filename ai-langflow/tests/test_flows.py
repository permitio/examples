"""Runs the shipped flows with lfx, as Langflow would.

PostgreSQL is replaced at PGVector's class by an in-memory vector store; the PDP and Ollama are the
browser test's mock servers, reached over HTTP.
"""

import json
from typing import Any

import pytest
from langchain_community.vectorstores.pgvector import PGVector
from langchain_core.documents import Document
from langchain_core.embeddings import Embeddings
from langchain_core.vectorstores import InMemoryVectorStore
from lfx.graph.graph.base import Graph

from e2e.mock_ollama import NO_CONTEXT_ANSWER
from example import flows, policy
from tests.conftest import API_KEY


class Store:
    """The vector store both flows share, and what was written to it."""

    def __init__(self) -> None:
        self.store: InMemoryVectorStore | None = None
        self.collections: set[str] = set()

    def from_documents(
        self, embedding: Embeddings, documents: list[Document], collection_name: str, **_: Any
    ) -> InMemoryVectorStore:
        self.collections.add(collection_name)
        self.store = InMemoryVectorStore(embedding=embedding)
        self.store.add_documents(documents)
        return self.store

    def from_existing_index(
        self, embedding: Embeddings, collection_name: str, **_: Any
    ) -> InMemoryVectorStore:
        self.collections.add(collection_name)
        assert self.store is not None, 'search before ingestion'
        return self.store


@pytest.fixture
def store(monkeypatch: pytest.MonkeyPatch) -> Store:
    state = Store()
    monkeypatch.setattr(PGVector, 'from_documents', state.from_documents)
    monkeypatch.setattr(PGVector, 'from_existing_index', state.from_existing_index)
    return state


@pytest.fixture(autouse=True)
def environment(monkeypatch: pytest.MonkeyPatch) -> None:
    """The global variables the flows name, and the mock servers allowed past SSRF protection."""
    monkeypatch.setenv('PERMIT_API_KEY', API_KEY)
    # PGVector's SSRF check resolves the host before the (replaced) store is built.
    monkeypatch.setenv('PGVECTOR_URL', 'postgresql+psycopg://langflow@127.0.0.1:5432/diagnoses')
    monkeypatch.setenv('LANGFLOW_SSRF_ALLOWED_HOSTS', '127.0.0.1')


def load(spec: flows.FlowSpec, values: dict[tuple[str, str], Any]) -> Graph:
    """The flow from flows/, with some field values replaced (node ID, field) -> value."""
    flow = json.loads(flows.flow_path(spec).read_text(encoding='utf-8'))
    for node in flow['data']['nodes']:
        template = node['data']['node']['template']
        for (node_id, field), value in values.items():
            if node['id'] == node_id:
                template[field]['value'] = value
    return Graph.from_payload(flow['data'], flow_id=spec.flow_id, flow_name=spec.name)


async def ingest(ollama_url: str) -> None:
    graph = load(flows.INGESTION, {('ingest_embeddings', 'base_url'): ollama_url})
    async for _ in graph.async_start(fallback_to_env_vars=True):
        pass


async def chat(pdp_url: str, ollama_url: str, user: str, question: str) -> dict[str, str]:
    """Run the chat flow and return the text of each Chat Output."""
    graph = load(
        flows.CHAT,
        {
            ('search_embeddings', 'base_url'): ollama_url,
            ('chat_model', 'base_url'): ollama_url,
            ('permit_filter', 'pdp_url'): pdp_url,
            ('permit_filter', 'user'): user,
        },
    )
    graph.get_vertex('chat_input').update_raw_params({'input_value': question}, overwrite=True)
    texts: dict[str, str] = {}
    async for result in graph.async_start(fallback_to_env_vars=True):
        vertex = getattr(result, 'vertex', None)
        if vertex is not None and vertex.id.endswith('_output'):
            texts[vertex.id] = vertex.built_object['message'].text
    return texts


def test_the_shipped_flows_match_the_code():
    for spec in flows.SPECS:
        assert flows.flow_path(spec).read_text(encoding='utf-8') == flows.render(spec), (
            f'{flows.flow_path(spec).name} is out of date: run `uv run python -m example.flows`'
        )


async def test_ingestion_stores_each_diagnosis_with_its_id(store, ollama_url):
    await ingest(ollama_url)

    assert store.collections == {flows.COLLECTION}
    assert store.store is not None
    documents = sorted(store.store.store.values(), key=lambda d: d['metadata']['diagnosis_id'])
    assert [(d['metadata']['diagnosis_id'], d['text']) for d in documents] == sorted(
        policy.DIAGNOSIS_TEXTS.items()
    )


@pytest.mark.parametrize('user', [u.key for u in policy.USERS])
async def test_chat_context_holds_only_the_diagnoses_the_user_may_view(
    store, pdp_url, ollama_url, user
):
    await ingest(ollama_url)

    texts = await chat(pdp_url, ollama_url, user, 'list all the recent diagnoses')

    viewable = policy.viewable(policy.user(user))
    expected = {f'- {text}' for key, text in policy.DIAGNOSIS_TEXTS.items() if key in viewable}
    assert set(texts['context_output'].splitlines()) == expected
    for key, text in policy.DIAGNOSIS_TEXTS.items():
        assert (text in texts['answer_output']) == (key in viewable)


async def test_chat_for_an_unknown_user_gets_no_diagnoses(store, pdp_url, ollama_url):
    await ingest(ollama_url)

    texts = await chat(pdp_url, ollama_url, 'nobody@health.app', 'any diabetes?')

    assert texts['context_output'] == ''
    assert texts['answer_output'] == NO_CONTEXT_ANSWER


async def test_chat_with_an_allow_all_pdp_leaks_every_diagnosis(
    store, allow_all_pdp_url, ollama_url
):
    """What the browser test's deliberate break relies on: without the filter, all three show."""
    await ingest(ollama_url)

    texts = await chat(allow_all_pdp_url, ollama_url, 'olga@health.app', 'any diabetes?')

    assert len(texts['context_output'].splitlines()) == len(policy.DIAGNOSIS_TEXTS)
