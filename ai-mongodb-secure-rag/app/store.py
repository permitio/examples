"""The `secure_rag.documents` collection: the documents, their embeddings and the vector index."""

import logging
import time
from collections.abc import Mapping
from typing import Any

from langchain_core.documents import Document as LangChainDocument
from langchain_mongodb.vectorstores import MongoDBAtlasVectorSearch
from pymongo import ASCENDING, MongoClient
from pymongo.collection import Collection
from pymongo.operations import SearchIndexModel

from app.documents import Document
from app.embeddings import EmbeddingModel

logger = logging.getLogger(__name__)

DATABASE = "secure_rag"
COLLECTION = "documents"
VECTOR_INDEX = "vector_index"
EMBEDDING_FIELD = "vector_embedding"
TEXT_FIELD = "content"
# The fields $vectorSearch may pre-filter on. The API filters on `document_id`.
FILTER_FIELDS = ("document_id", "department")


def documents_collection(client: MongoClient[dict[str, Any]]) -> Collection[dict[str, Any]]:
    """The collection the example keeps its documents in."""
    return client[DATABASE][COLLECTION]


def vector_index_definition(dimensions: int) -> dict[str, Any]:
    """The Atlas Vector Search index: the embedding, plus the fields a search can filter on."""
    fields: list[dict[str, Any]] = [
        {
            "type": "vector",
            "path": EMBEDDING_FIELD,
            "numDimensions": dimensions,
            "similarity": "cosine",
        }
    ]
    fields += [{"type": "filter", "path": path} for path in FILTER_FIELDS]
    return {"fields": fields}


def indexed_dimensions(index: Mapping[str, Any]) -> int | None:
    """The vector size a search index, as `list_search_indexes` lists it, is defined for."""
    for field in index.get("latestDefinition", {}).get("fields", []):
        if field.get("type") == "vector":
            return field.get("numDimensions")
    return None


class DocumentStore:
    """Writes documents with their embeddings, and searches them by meaning."""

    def __init__(self, collection: Collection[dict[str, Any]], model: EmbeddingModel) -> None:
        self.collection = collection
        self.model = model
        self.vector_store = MongoDBAtlasVectorSearch(
            collection=collection,
            embedding=model.embeddings,
            index_name=VECTOR_INDEX,
            text_key=TEXT_FIELD,
            embedding_key=EMBEDDING_FIELD,
            relevance_score_fn="cosine",
        )

    def ensure_indexes(self, timeout_seconds: float = 120) -> None:
        """Creates the unique `document_id` index and the vector index, and waits until searchable.

        A vector index built for another embedding size (after `OPENAI_API_KEY` was added or
        removed) is redefined for this model's size.
        """
        self.collection.create_index([("document_id", ASCENDING)], unique=True, name="document_id")
        definition = vector_index_definition(self.model.dimensions)
        existing = next(iter(self.collection.list_search_indexes(VECTOR_INDEX)), None)
        if existing is None:
            logger.info("Creating the vector index %s", VECTOR_INDEX)
            self.collection.create_search_index(
                SearchIndexModel(definition=definition, name=VECTOR_INDEX, type="vectorSearch")
            )
        elif indexed_dimensions(existing) != self.model.dimensions:
            logger.info("Redefining the vector index %s for %s", VECTOR_INDEX, self.model.name)
            self.collection.update_search_index(VECTOR_INDEX, definition)
        self._wait_until_queryable(timeout_seconds)

    def _wait_until_queryable(self, timeout_seconds: float) -> None:
        deadline = time.monotonic() + timeout_seconds
        while True:
            index = next(iter(self.collection.list_search_indexes(VECTOR_INDEX)), None)
            if (
                index is not None
                and index.get("queryable")
                and index.get("status") == "READY"
                and indexed_dimensions(index) == self.model.dimensions
            ):
                return
            if time.monotonic() > deadline:
                status = None if index is None else index.get("status")
                msg = f"The vector index {VECTOR_INDEX} is not ready after {timeout_seconds}s "
                msg += f"(status {status}). Check the MongoDB logs."
                raise TimeoutError(msg)
            time.sleep(1)

    def upsert(self, document: Document) -> bool:
        """Stores the document and its embedding. Returns False when it was already up to date."""
        stored = self.collection.find_one(
            {"document_id": document.document_id},
            {"content_hash": 1, "embedding_model": 1, "department": 1},
        )
        if (
            stored is not None
            and stored.get("content_hash") == document.content_hash
            and stored.get("embedding_model") == self.model.name
            and stored.get("department") == document.department
        ):
            return False
        embedding = self.model.embeddings.embed_documents([document.content])[0]
        self.collection.update_one(
            {"document_id": document.document_id},
            {
                "$set": {
                    "document_id": document.document_id,
                    "filename": document.filename,
                    "department": document.department,
                    "author": document.author,
                    "confidential": document.confidential,
                    "title": document.title,
                    TEXT_FIELD: document.content,
                    "content_hash": document.content_hash,
                    "embedding_model": self.model.name,
                    EMBEDDING_FIELD: embedding,
                }
            },
            upsert=True,
        )
        return True

    def delete(self, document_id: str) -> None:
        """Removes the document, if it is there."""
        self.collection.delete_one({"document_id": document_id})

    def document_ids(self) -> set[str]:
        """The IDs of every stored document."""
        return {doc["document_id"] for doc in self.collection.find({}, {"document_id": 1})}

    async def search(self, query: str, allowed_ids: list[str], k: int) -> list[LangChainDocument]:
        """The `k` documents closest to `query`, among `allowed_ids` only.

        The filter is part of the $vectorSearch stage, so a document the user may not read is never
        a candidate, rather than being dropped after the search.
        """
        return await self.vector_store.asimilarity_search(
            query, k=k, pre_filter={"document_id": {"$in": allowed_ids}}
        )
