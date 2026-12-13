"""Six Chroma collections: every record rendered at every level, one collection per type and level.

"Render, then index": a record goes into `product_masked` as its masked rendering, so the text a
search in that collection ranks on, and the text it returns, never held a withheld value. The
index lives in memory and is rebuilt at every start.
"""

from collections.abc import Sequence
from dataclasses import dataclass

import chromadb
from chromadb.config import Settings as ChromaSettings
from langchain_chroma import Chroma
from langchain_core.documents import Document as Passage
from langchain_core.embeddings import Embeddings

from app.records import Catalog, Document, Product, ResourceType
from app.redaction import LEVELS, Level, render, to_passage

RESOURCE_TYPES: tuple[ResourceType, ...] = ("product", "document")


def collection_name(resource_type: ResourceType, level: Level) -> str:
    """`product_full`, `document_name` and so on."""
    return f"{resource_type}_{level}"


def passage_for(record: Product | Document, level: Level) -> Passage:
    """The record at `level` as a passage, with the metadata retrieval and the gate read."""
    rendered = render(record, level)
    return Passage(
        page_content=to_passage(rendered),
        metadata={"record_id": record.key, "resource_type": rendered.type, "level": level},
    )


@dataclass(frozen=True)
class Index:
    """The six collections, by resource type and level."""

    stores: dict[tuple[ResourceType, Level], Chroma]

    def store(self, resource_type: ResourceType, level: Level) -> Chroma:
        """The collection of one type and level."""
        return self.stores[(resource_type, level)]


async def build_index(catalog: Catalog, embeddings: Embeddings) -> Index:
    """Embeds every record at every level into its collection, replacing what was there."""
    client = chromadb.EphemeralClient(ChromaSettings(anonymized_telemetry=False))
    existing = {collection.name for collection in client.list_collections()}
    records: dict[ResourceType, Sequence[Product | Document]] = {
        "product": list(catalog.products.values()),
        "document": list(catalog.documents.values()),
    }
    stores: dict[tuple[ResourceType, Level], Chroma] = {}
    for resource_type in RESOURCE_TYPES:
        for level in LEVELS:
            name = collection_name(resource_type, level)
            if name in existing:
                client.delete_collection(name)
            store = Chroma(collection_name=name, client=client, embedding_function=embeddings)
            passages = [passage_for(record, level) for record in records[resource_type]]
            await store.aadd_documents(passages, ids=[p.metadata["record_id"] for p in passages])
            stores[(resource_type, level)] = store
    return Index(stores)
