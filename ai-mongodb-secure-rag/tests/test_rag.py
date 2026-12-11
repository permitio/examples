from langchain_core.documents import Document as LangChainDocument

from app.config import Settings
from app.rag import SNIPPET_LENGTH, create_llm, source


def test_long_text_is_cut_to_a_snippet():
    doc = LangChainDocument(page_content="a" * 500, metadata={"document_id": "x"})
    snippet = source(doc)["snippet"]
    assert snippet == "a" * SNIPPET_LENGTH + "..."


def test_missing_metadata_is_marked_unknown():
    assert source(LangChainDocument(page_content="short", metadata={})) == {
        "document_id": "unknown",
        "filename": "unknown",
        "department": "unknown",
        "author": "unknown",
        "confidential": False,
        "snippet": "short",
    }


def test_no_llm_without_a_key():
    assert create_llm(Settings(permit_api_key="k")) is None


def test_llm_uses_the_configured_model():
    llm = create_llm(
        Settings(permit_api_key="k", openai_api_key="sk-test", openai_chat_model="gpt-test")
    )
    assert llm is not None
    assert getattr(llm, "model_name", None) == "gpt-test"
