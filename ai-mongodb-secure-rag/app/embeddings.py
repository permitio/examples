"""The embedding model: OpenAI's with an API key, a local keyword model without one."""

import hashlib
import math
import re
from dataclasses import dataclass

from langchain_core.embeddings import Embeddings
from langchain_openai import OpenAIEmbeddings

from app.config import Settings

OPENAI_EMBEDDING_MODEL = "text-embedding-3-small"
OPENAI_EMBEDDING_DIMENSIONS = 1536
KEYWORD_DIMENSIONS = 512
_WORD = re.compile(r"[a-z0-9]+")


class KeywordEmbeddings(Embeddings):
    """Counts each word into one of `dimensions` buckets: texts that share words point alike.

    No semantic understanding, no network and no key: enough to run and test the example's
    permission filter without an OpenAI account.
    """

    def __init__(self, dimensions: int = KEYWORD_DIMENSIONS) -> None:
        self.dimensions = dimensions

    def _embed(self, text: str) -> list[float]:
        vector = [0.0] * self.dimensions
        for word in _WORD.findall(text.lower()):
            if len(word) < 3:
                continue
            digest = hashlib.blake2b(word.encode(), digest_size=8).digest()
            vector[int.from_bytes(digest) % self.dimensions] += 1.0
        norm = math.sqrt(sum(value * value for value in vector))
        if norm == 0:
            # $vectorSearch with cosine similarity rejects a zero vector.
            vector[0] = 1.0
            return vector
        return [value / norm for value in vector]

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        """Embeds each text."""
        return [self._embed(text) for text in texts]

    def embed_query(self, text: str) -> list[float]:
        """Embeds the query the same way as the documents."""
        return self._embed(text)


@dataclass(frozen=True)
class EmbeddingModel:
    """An embedding model, the name stored with each document, and its vector size."""

    name: str
    dimensions: int
    embeddings: Embeddings


def create_embedding_model(settings: Settings) -> EmbeddingModel:
    """OpenAI's model when `OPENAI_API_KEY` is set, the keyword model otherwise."""
    if settings.openai_api_key is None:
        return EmbeddingModel("keyword", KEYWORD_DIMENSIONS, KeywordEmbeddings())
    return EmbeddingModel(
        OPENAI_EMBEDDING_MODEL,
        OPENAI_EMBEDDING_DIMENSIONS,
        OpenAIEmbeddings(model=OPENAI_EMBEDDING_MODEL, api_key=settings.openai_api_key),
    )
