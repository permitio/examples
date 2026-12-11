import math

from langchain_openai import OpenAIEmbeddings

from app.config import Settings
from app.embeddings import KEYWORD_DIMENSIONS, KeywordEmbeddings, create_embedding_model


def cosine(a: list[float], b: list[float]) -> float:
    return sum(x * y for x, y in zip(a, b, strict=True))


def test_keyword_vectors_are_unit_length():
    vector = KeywordEmbeddings().embed_query("The 2024 budget forecast")
    assert len(vector) == KEYWORD_DIMENSIONS
    assert math.isclose(math.sqrt(sum(v * v for v in vector)), 1.0)


def test_shared_words_score_higher():
    model = KeywordEmbeddings()
    query = model.embed_query("budget forecast")
    budget, roadmap = model.embed_documents(
        ["The budget forecast for next year", "The product roadmap and its features"]
    )
    assert cosine(query, budget) > cosine(query, roadmap)


def test_text_without_words_still_gets_a_vector():
    vector = KeywordEmbeddings().embed_query("?! a")
    assert vector[0] == 1.0
    assert sum(vector) == 1.0


def test_without_openai_key_the_keyword_model_is_used():
    model = create_embedding_model(Settings(permit_api_key="k", openai_api_key=""))
    assert model.name == "keyword"
    assert isinstance(model.embeddings, KeywordEmbeddings)


def test_with_openai_key_openai_embeds():
    model = create_embedding_model(Settings(permit_api_key="k", openai_api_key="sk-test"))
    assert model.name == "text-embedding-3-small"
    assert model.dimensions == 1536
    assert isinstance(model.embeddings, OpenAIEmbeddings)
