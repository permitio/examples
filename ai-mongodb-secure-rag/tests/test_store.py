from types import SimpleNamespace
from typing import Any, cast

import pytest
from pymongo.collection import Collection
from pymongo.operations import SearchIndexModel

from app.embeddings import EmbeddingModel, KeywordEmbeddings
from app.store import DocumentStore, vector_index_definition
from tests.fakes import BUDGET, make_document


class FakeCollection:
    """The parts of a pymongo collection the store uses, with a search index that is ready."""

    # langchain-mongodb tags the client with its driver info when the vector store is created.
    database = SimpleNamespace(client=SimpleNamespace(append_metadata=lambda _info: None))

    def __init__(self, index_ready: bool = True) -> None:
        self.docs: dict[str, dict[str, Any]] = {}
        self.search_indexes: dict[str, dict[str, Any]] = {}
        self.index_ready = index_ready
        self.calls: list[str] = []

    def create_index(self, keys: list[tuple[str, int]], unique: bool, name: str) -> str:
        self.calls.append(f"create_index {name} unique={unique}")
        return name

    def list_search_indexes(self, name: str) -> list[dict[str, Any]]:
        index = self.search_indexes.get(name)
        return [] if index is None else [index]

    def _store_index(self, name: str, definition: dict[str, Any]) -> None:
        status = "READY" if self.index_ready else "BUILDING"
        self.search_indexes[name] = {
            "name": name,
            "latestDefinition": definition,
            "status": status,
            "queryable": self.index_ready,
        }

    def create_search_index(self, model: SearchIndexModel) -> None:
        document = model.document
        self.calls.append(f"create_search_index {document['name']} {document['type']}")
        self._store_index(document["name"], document["definition"])

    def update_search_index(self, name: str, definition: dict[str, Any]) -> None:
        self.calls.append(f"update_search_index {name}")
        self._store_index(name, definition)

    def find_one(self, query: dict[str, Any], projection: dict[str, int]) -> dict[str, Any] | None:
        return self.docs.get(query["document_id"])

    def update_one(self, query: dict[str, Any], update: dict[str, Any], upsert: bool) -> None:
        self.calls.append(f"update_one {query['document_id']}")
        self.docs[query["document_id"]] = update["$set"]

    def delete_one(self, query: dict[str, Any]) -> None:
        self.docs.pop(query["document_id"], None)

    def find(self, query: dict[str, Any], projection: dict[str, int]) -> list[dict[str, Any]]:
        return list(self.docs.values())


def make_store(collection: FakeCollection, dimensions: int = 16) -> DocumentStore:
    model = EmbeddingModel(f"keyword-{dimensions}", dimensions, KeywordEmbeddings(dimensions))
    return DocumentStore(cast("Collection[dict[str, Any]]", collection), model)


def test_indexes_are_created_once():
    collection = FakeCollection()
    store = make_store(collection)
    store.ensure_indexes()
    store.ensure_indexes()
    assert collection.calls.count("create_search_index vector_index vectorSearch") == 1
    assert "update_search_index vector_index" not in collection.calls
    assert "create_index document_id unique=True" in collection.calls
    definition = collection.search_indexes["vector_index"]["latestDefinition"]
    assert definition == vector_index_definition(16)
    assert {"type": "filter", "path": "document_id"} in definition["fields"]


def test_index_for_another_vector_size_is_redefined():
    collection = FakeCollection()
    make_store(collection, dimensions=16).ensure_indexes()
    make_store(collection, dimensions=32).ensure_indexes()
    assert "update_search_index vector_index" in collection.calls
    fields = collection.search_indexes["vector_index"]["latestDefinition"]["fields"]
    assert fields[0]["numDimensions"] == 32


def test_index_that_never_gets_ready_times_out():
    store = make_store(FakeCollection(index_ready=False))
    with pytest.raises(TimeoutError, match="BUILDING"):
        store.ensure_indexes(timeout_seconds=0)


def test_upsert_embeds_new_and_changed_documents_only():
    collection = FakeCollection()
    store = make_store(collection)
    assert store.upsert(BUDGET) is True
    assert store.upsert(BUDGET) is False
    changed = make_document(BUDGET.document_id, "finance", "New text")
    assert store.upsert(changed) is True
    stored = collection.docs[BUDGET.document_id]
    assert stored["content"] == "New text"
    assert len(stored["vector_embedding"]) == 16
    assert stored["embedding_model"] == "keyword-16"


def test_new_embedding_model_or_department_re_embeds():
    collection = FakeCollection()
    make_store(collection, dimensions=16).upsert(BUDGET)
    assert make_store(collection, dimensions=32).upsert(BUDGET) is True
    moved = make_document(BUDGET.document_id, "marketing", BUDGET.content)
    assert make_store(collection, dimensions=32).upsert(moved) is True


def test_delete_and_list_ids():
    collection = FakeCollection()
    store = make_store(collection)
    store.upsert(BUDGET)
    assert store.document_ids() == {BUDGET.document_id}
    store.delete(BUDGET.document_id)
    store.delete(BUDGET.document_id)
    assert store.document_ids() == set()
