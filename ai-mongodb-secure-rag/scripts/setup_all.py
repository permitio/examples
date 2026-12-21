"""Sets the example up in Permit and MongoDB. Run: `uv run python -m scripts.setup_all`.

1. `setup_rebac`: the resources, relation, roles and role derivation.
2. `setup_departments`: the three department instances.
3. `setup_users`: the four demo users, each a `member` of their department.
4. The MongoDB indexes: a unique index on `document_id` and the vector search index.
5. `sync_documents`: every file in `docs/`, to MongoDB with its embedding and to Permit.
6. Waits until the PDP answers as the policy says and the vector index has every document.

Every step can run again: Permit writes are create-or-update, and unchanged files are skipped.
"""

import asyncio
import logging
import time
from collections import defaultdict
from pathlib import Path
from typing import Any

from permit import Permit
from pymongo import MongoClient

from app.authz import create_permit, readable_document_ids
from app.config import get_settings
from app.documents import DocumentError, load_document, markdown_files
from app.embeddings import create_embedding_model
from app.store import DocumentStore, documents_collection
from scripts.setup_departments import setup_departments
from scripts.setup_rebac import setup_rebac
from scripts.setup_users import USERS, setup_users
from scripts.sync_documents import sync_documents

logger = logging.getLogger(__name__)

WAIT_SECONDS = 120


def expected_readable(docs_dir: Path) -> dict[str, list[str]]:
    """The document IDs each demo user should be able to read: their department's documents."""
    by_department: dict[str, list[str]] = defaultdict(list)
    for path in markdown_files(docs_dir):
        try:
            document = load_document(path, docs_dir)
        except DocumentError:
            continue
        by_department[document.department].append(document.document_id)
    return {user.key: sorted(by_department[user.department]) for user in USERS}


async def wait_for_pdp(
    permit: Permit, expected: dict[str, list[str]], limit_seconds: float
) -> None:
    """Waits until the PDP gives each demo user exactly the documents of their department.

    Raises:
        TimeoutError: The PDP still answered otherwise after `limit_seconds` seconds.
    """
    deadline = time.monotonic() + limit_seconds
    while True:
        wrong = {}
        for user_key, ids in expected.items():
            got = await readable_document_ids(permit, user_key)
            if got != ids:
                wrong[user_key] = got
        if not wrong:
            logger.info("The PDP answers as the policy says for %d users", len(expected))
            return
        if time.monotonic() > deadline:
            msg = f"After {limit_seconds}s the PDP still answers {wrong}, expected {expected}. "
            msg += "Check the pdp container's logs."
            raise TimeoutError(msg)
        await asyncio.sleep(2)


async def wait_for_search(store: DocumentStore, ids: list[str], limit_seconds: float) -> None:
    """Waits until the vector index returns every synced document.

    Raises:
        TimeoutError: The search still missed documents after `limit_seconds` seconds.
    """
    deadline = time.monotonic() + limit_seconds
    while True:
        found = await store.search("document", ids, k=max(len(ids), 1))
        missing = set(ids) - {doc.metadata.get("document_id") for doc in found}
        if not missing:
            logger.info("The vector index has all %d documents", len(ids))
            return
        if time.monotonic() > deadline:
            msg = f"After {limit_seconds}s the vector index still misses {sorted(missing)}"
            raise TimeoutError(msg)
        await asyncio.sleep(2)


async def setup_all() -> None:
    """Runs every step against the settings' Permit environment and MongoDB."""
    settings = get_settings()
    permit = create_permit(settings)
    if settings.skip_permit_setup:
        logger.warning("SKIP_PERMIT_SETUP is set: nothing is written to Permit")
    else:
        await setup_rebac(permit)
        await setup_departments(permit)
        await setup_users(permit)

    mongo: MongoClient[dict[str, Any]] = MongoClient(settings.mongodb_uri.get_secret_value())
    try:
        model = create_embedding_model(settings)
        logger.info("Embedding with %s (%d dimensions)", model.name, model.dimensions)
        store = DocumentStore(documents_collection(mongo), model)
        await asyncio.to_thread(store.ensure_indexes)
        writer = None if settings.skip_permit_setup else permit
        synced = await sync_documents(writer, store, settings.docs_dir)
        await wait_for_pdp(permit, expected_readable(settings.docs_dir), WAIT_SECONDS)
        await wait_for_search(store, synced, WAIT_SECONDS)
    finally:
        mongo.close()
    logger.info("Setup finished")


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    asyncio.run(setup_all())
