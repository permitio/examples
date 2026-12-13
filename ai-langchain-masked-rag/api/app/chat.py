"""One chat turn: retrieve at the user's levels, check every passage again, then ask the model.

1. Documents: one `PermitSelfQueryRetriever` per level. Each asks the PDP which documents the user
   has `view_<level>` on (roles and derived roles), searches only those in that level's
   collection, and refuses a result outside them.
2. Products: their rules read attributes, which the retriever's permission list does not cover,
   so one bulk check gives the user's level on each product, then each level's collection is
   searched for those products only.
3. Merge: a record found at two levels keeps the higher one; at most `MAX_PASSAGES`.
4. Gate: `LangchainPermissionsCheckTool` asks the PDP again about the exact level written on each
   passage. Anything but `{"allowed": True}` drops the passage.
5. No passage left: a fixed answer, and the model is not called.
6. The model gets the passages and the question, nothing about the user.
"""

import asyncio
import logging
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import Any

from langchain_core.documents import Document as Passage
from langchain_core.language_models import BaseChatModel
from langchain_core.messages import HumanMessage, SystemMessage
from langchain_core.retrievers import BaseRetriever
from langchain_core.runnables import RunnableLambda
from langchain_core.structured_query import StructuredQuery
from langchain_core.tools import BaseTool
from langchain_permit import LangchainPermissionsCheckTool, PermitSelfQueryRetriever
from permit import Permit

from app.access import levels_for, resource_of
from app.index import Index
from app.records import Catalog, Document, Product, ResourceType
from app.redaction import LEVELS, Level
from app.settings import PermitSettings

logger = logging.getLogger("app.chat")

MAX_PASSAGES = 8
PER_COLLECTION = 2

REFUSAL = "I can't find anything about that in the records you may see."

SYSTEM_PROMPT = """You answer questions for staff of Dapplewren Toy Co.
Use only the records below. They are everything this user may see.
A line that starts with "Withheld:" lists fields this user may not see. Never guess a withheld
value: say it is not available at their access level.
If the records do not answer the question, say you cannot find it in the records available to
this user.

Records:
"""

# The question goes to the search as typed, with no filter of its own. The retriever still adds
# the filter on the user's permitted IDs and checks every result against them. The default query
# constructor would ask the model to write a filter: one more model call per level, over fields
# that are only IDs.
PASS_THROUGH_QUERY = RunnableLambda(
    lambda x: StructuredQuery(query=x["query"], filter=None, limit=None)
)


class ModelUnavailableError(RuntimeError):
    """The chat model's endpoint failed or could not be reached."""


@dataclass(frozen=True)
class Source:
    """A record the model was given, at the level it was given."""

    type: ResourceType
    key: str
    label: str
    level: Level


@dataclass(frozen=True)
class Answer:
    """The model's answer, whether it was refused, and exactly what the model was given."""

    answer: str
    refused: bool
    sources: list[Source]
    context: list[str]


DocumentRetrieverFactory = Callable[[str, Level], BaseRetriever]


def permit_document_retrievers(
    settings: PermitSettings, index: Index, llm: BaseChatModel, k: int = PER_COLLECTION
) -> DocumentRetrieverFactory:
    """Builds, per user and level, the retriever over that level's document collection."""

    def build(user: str, level: Level) -> BaseRetriever:
        return PermitSelfQueryRetriever(
            api_key=settings.api_key,
            pdp_url=settings.pdp_url,
            user={"key": user},
            resource_type="document",
            action=f"view_{level}",
            vectorstore=index.store("document", level),
            id_field="record_id",
            # Required by the retriever; with the pass-through query constructor it is not called.
            llm=llm,
            query_constructor=PASS_THROUGH_QUERY,
            search_kwargs={"k": k},
        )

    return build


def _rank(passage: Passage) -> int:
    return LEVELS.index(passage.metadata["level"])


def merge(passages: Sequence[Passage]) -> list[Passage]:
    """One passage per record at its highest level, highest levels first, at most MAX_PASSAGES."""
    best: dict[tuple[str, str], Passage] = {}
    for passage in passages:
        ident = (passage.metadata["resource_type"], passage.metadata["record_id"])
        if ident not in best or _rank(passage) < _rank(best[ident]):
            best[ident] = passage
    return sorted(best.values(), key=_rank)[:MAX_PASSAGES]


def build_messages(
    question: str, passages: Sequence[Passage]
) -> list[SystemMessage | HumanMessage]:
    """The system message (instructions and the passages) and the question, as typed."""
    records = "\n".join(f"[{i}] {p.page_content}" for i, p in enumerate(passages, start=1))
    return [SystemMessage(SYSTEM_PROMPT + records), HumanMessage(question)]


class Chat:
    """Answers one question for one user, from the records at that user's levels."""

    def __init__(
        self,
        *,
        permit: Permit,
        catalog: Catalog,
        index: Index,
        llm: BaseChatModel,
        document_retrievers: DocumentRetrieverFactory,
        check_tool: BaseTool | None = None,
        per_collection: int = PER_COLLECTION,
    ) -> None:
        """Wires the chat to the PDP, the records, the index and the model."""
        self._permit = permit
        self._catalog = catalog
        self._index = index
        self._llm = llm
        self._document_retrievers = document_retrievers
        self._check_tool = check_tool or LangchainPermissionsCheckTool(permit=permit)
        self._per_collection = per_collection

    async def _documents(self, user: str, question: str) -> list[Passage]:
        retrievers = [self._document_retrievers(user, level) for level in LEVELS]
        found = await asyncio.gather(*(r.ainvoke(question) for r in retrievers))
        return [passage for passages in found for passage in passages]

    async def _products(self, user: str, question: str) -> list[Passage]:
        products = list(self._catalog.products.values())
        levels = await levels_for(self._permit, user, products)
        searches = []
        for level in LEVELS:
            keys = [key for key, lv in levels.items() if lv == level]
            if keys:
                store = self._index.store("product", level)
                searches.append(
                    store.asimilarity_search(
                        question, k=self._per_collection, filter={"record_id": {"$in": keys}}
                    )
                )
        found = await asyncio.gather(*searches)
        return [passage for passages in found for passage in passages]

    def _record(self, passage: Passage) -> Product | Document:
        key = passage.metadata["record_id"]
        if passage.metadata["resource_type"] == "product":
            return self._catalog.products[key]
        return self._catalog.documents[key]

    async def _allowed(self, user: str, passage: Passage) -> bool:
        decision = await self._check_tool.ainvoke(
            {
                "user": user,
                "action": f"view_{passage.metadata['level']}",
                "resource": resource_of(self._record(passage)),
            }
        )
        return decision == {"allowed": True}

    async def gate(self, user: str, passages: Sequence[Passage]) -> list[Passage]:
        """The passages the PDP allows at the level written on each. Fails closed."""
        decisions = await asyncio.gather(*(self._allowed(user, p) for p in passages))
        kept: list[Passage] = []
        dropped: list[str] = []
        for passage, ok in zip(passages, decisions, strict=True):
            if ok:
                kept.append(passage)
            else:
                dropped.append(passage.metadata["record_id"])
        if dropped:
            logger.warning("gate dropped %s for %s", dropped, user)
        return kept

    def _source(self, passage: Passage) -> Source:
        record = self._record(passage)
        label = record.name if isinstance(record, Product) else record.title
        return Source(
            type=passage.metadata["resource_type"],
            key=record.key,
            label=label,
            level=passage.metadata["level"],
        )

    async def retrieve(self, user: str, question: str) -> list[Passage]:
        """Steps 1 and 2: the passages found at the user's levels, before merge and gate."""
        documents, products = await asyncio.gather(
            self._documents(user, question), self._products(user, question)
        )
        return [*documents, *products]

    async def ask(self, user: str, question: str) -> Answer:
        """Answers `question` for `user`. Raises PermitConnectionError if the PDP is down."""
        passages = await self.gate(user, merge(await self.retrieve(user, question)))
        logger.info(
            "chat for %s: %s",
            user,
            [f"{p.metadata['record_id']}@{p.metadata['level']}" for p in passages],
        )
        if not passages:
            return Answer(answer=REFUSAL, refused=True, sources=[], context=[])
        try:
            reply = await self._llm.ainvoke(build_messages(question, passages))
        except Exception as error:
            raise ModelUnavailableError(type(error).__name__) from error
        return Answer(
            answer=_text_of(reply.content),
            refused=False,
            sources=[self._source(p) for p in passages],
            context=[p.page_content for p in passages],
        )


def _text_of(content: str | list[Any]) -> str:
    if isinstance(content, str):
        return content.strip()
    return "".join(part if isinstance(part, str) else part.get("text", "") for part in content)
