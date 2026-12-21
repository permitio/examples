"""Turns the permitted documents a search found into an answer and its sources."""

from typing import Any

from langchain_core.documents import Document as LangChainDocument
from langchain_core.language_models import BaseChatModel
from langchain_core.output_parsers import StrOutputParser
from langchain_core.prompts import ChatPromptTemplate
from langchain_openai import ChatOpenAI

from app.config import Settings

NO_INFORMATION = "I don't have enough information to answer this question."
NOT_ALLOWED = "You are not allowed to read any documents."
NO_LLM = (
    "OPENAI_API_KEY is not set, so no model writes an answer. The sources are the passages you "
    "may read that match the question best."
)
SNIPPET_LENGTH = 200

PROMPT = ChatPromptTemplate.from_template(
    """Answer the question based only on the following context.

Context:
{context}

Question:
{question}

If the information isn't in the context, answer exactly: "{no_information}"
"""
)


def create_llm(settings: Settings) -> BaseChatModel | None:
    """OpenAI's chat model when `OPENAI_API_KEY` is set, otherwise none."""
    if settings.openai_api_key is None:
        return None
    return ChatOpenAI(model=settings.openai_chat_model, api_key=settings.openai_api_key)


def no_match(allowed_ids: list[str]) -> str:
    """The answer when none of the documents the user may read answers the question."""
    return (
        "No documents match your query due to permission restrictions. "
        f"You only have access to documents: {allowed_ids}."
    )


def source(doc: LangChainDocument) -> dict[str, Any]:
    """A search result as the API lists it: where it comes from and how it starts."""
    text = doc.page_content
    snippet = text if len(text) <= SNIPPET_LENGTH else text[:SNIPPET_LENGTH] + "..."
    return {
        "document_id": doc.metadata.get("document_id", "unknown"),
        "filename": doc.metadata.get("filename", "unknown"),
        "department": doc.metadata.get("department", "unknown"),
        "author": doc.metadata.get("author", "unknown"),
        "confidential": doc.metadata.get("confidential", False),
        "snippet": snippet,
    }


async def answer(
    question: str,
    docs: list[LangChainDocument],
    allowed_ids: list[str],
    llm: BaseChatModel | None,
) -> tuple[str, list[dict[str, Any]]]:
    """The answer and its sources, written from `docs` only: the documents the user may read."""
    if not docs:
        return no_match(allowed_ids), []
    sources = [source(doc) for doc in docs]
    if llm is None:
        return NO_LLM, sources
    chain = PROMPT | llm | StrOutputParser()
    context = "\n\n".join(doc.page_content for doc in docs)
    text = await chain.ainvoke(
        {"context": context, "question": question, "no_information": NO_INFORMATION}
    )
    if text.strip() == NO_INFORMATION:
        return no_match(allowed_ids), []
    return text, sources
