"""Six in-memory vector stores: every record rendered at every level, one store per type and level.

"Render, then index": a record goes into the `product` `masked` store as its masked rendering, so
the text a search in that store ranks on, and the text it returns, never held a withheld value.
The stores live in memory and are rebuilt at every start.
"""

from collections.abc import Callable, Collection, Sequence
from dataclasses import dataclass

from langchain_core.documents import Document as Passage
from langchain_core.embeddings import Embeddings
from langchain_core.structured_query import (
    Comparator,
    Comparison,
    Operation,
    Operator,
    StructuredQuery,
    Visitor,
)
from langchain_core.vectorstores import InMemoryVectorStore

from app.records import Catalog, Document, Product, ResourceType
from app.redaction import LEVELS, Level, render, to_passage

RESOURCE_TYPES: tuple[ResourceType, ...] = ("product", "document")

PassageFilter = Callable[[Passage], bool]


def passage_for(record: Product | Document, level: Level) -> Passage:
    """The record at `level` as a passage, with the metadata retrieval and the gate read."""
    rendered = render(record, level)
    return Passage(
        page_content=to_passage(rendered),
        metadata={"record_id": record.key, "resource_type": rendered.type, "level": level},
    )


def record_in(keys: Collection[str]) -> PassageFilter:
    """A filter that keeps the passages of the records in `keys`."""
    allowed = frozenset(keys)
    return lambda passage: passage.metadata.get("record_id") in allowed


class PassageFilterTranslator(Visitor):
    """Turns a LangChain structured query's filter into the function `InMemoryVectorStore` takes.

    LangChain's self-query retrievers write their filter in a store-neutral language, and each
    store has a translator to its own filter. `InMemoryVectorStore` filters with a function on
    each passage, and LangChain ships no translator for it. `PermitSelfQueryRetriever` writes
    `record_id IN (the user's permitted IDs)` (`EQ` and `OR` with a translator that has no `IN`),
    joined to the query's own filter with AND; this translator handles exactly those.
    """

    allowed_comparators = (Comparator.EQ, Comparator.IN)
    allowed_operators = (Operator.AND, Operator.OR)

    def visit_comparison(self, comparison: Comparison) -> PassageFilter:
        """`attribute == value`, or `attribute in value`, on the passage's metadata."""
        self._validate_func(comparison.comparator)
        attribute, value = comparison.attribute, comparison.value
        if comparison.comparator == Comparator.IN:
            return lambda passage: passage.metadata.get(attribute) in value
        return lambda passage: passage.metadata.get(attribute) == value

    def visit_operation(self, operation: Operation) -> PassageFilter:
        """Every argument (`AND`) or any argument (`OR`) keeps the passage."""
        self._validate_func(operation.operator)
        parts: list[PassageFilter] = [argument.accept(self) for argument in operation.arguments]
        combine = all if operation.operator == Operator.AND else any
        return lambda passage: combine(part(passage) for part in parts)

    def visit_structured_query(
        self, structured_query: StructuredQuery
    ) -> tuple[str, dict[str, PassageFilter]]:
        """The query text, and the search's `filter` argument when the query has a filter."""
        if structured_query.filter is None:
            return structured_query.query, {}
        return structured_query.query, {"filter": structured_query.filter.accept(self)}


@dataclass(frozen=True)
class Index:
    """The six stores, by resource type and level."""

    stores: dict[tuple[ResourceType, Level], InMemoryVectorStore]

    def store(self, resource_type: ResourceType, level: Level) -> InMemoryVectorStore:
        """The store of one type and level."""
        return self.stores[(resource_type, level)]


async def build_index(catalog: Catalog, embeddings: Embeddings) -> Index:
    """Embeds every record at every level into a new store for its type and level."""
    records: dict[ResourceType, Sequence[Product | Document]] = {
        "product": list(catalog.products.values()),
        "document": list(catalog.documents.values()),
    }
    stores: dict[tuple[ResourceType, Level], InMemoryVectorStore] = {}
    for resource_type in RESOURCE_TYPES:
        for level in LEVELS:
            store = InMemoryVectorStore(embeddings)
            passages = [passage_for(record, level) for record in records[resource_type]]
            await store.aadd_documents(passages, ids=[p.metadata["record_id"] for p in passages])
            stores[(resource_type, level)] = store
    return Index(stores)
