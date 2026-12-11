"""Syncs `docs/` to MongoDB and to Permit. Run: `uv run python -m scripts.sync_documents`.

For each Markdown file: the text and its embedding in MongoDB, a `document` instance in Permit with
`author`, `confidential`, `department` and `title` attributes, and a `parent` relationship tuple
from its department. Documents whose file is gone are removed from both.
"""

import asyncio
import logging
from pathlib import Path
from typing import Any

from permit import Permit
from permit.exceptions import PermitAlreadyExistsError, PermitNotFoundError
from pymongo import MongoClient

from app.authz import DOCUMENT, TENANT, create_permit
from app.config import get_settings
from app.documents import Document, DocumentError, load_document, markdown_files
from app.embeddings import create_embedding_model
from app.store import DocumentStore, documents_collection
from scripts.setup_rebac import DEPARTMENT, PARENT

logger = logging.getLogger(__name__)

PAGE_SIZE = 100


async def sync_to_permit(permit: Permit, document: Document) -> None:
    """Creates or updates the document instance, and makes its department its only `parent`."""
    instance = f"{DOCUMENT}:{document.document_id}"
    attributes = {
        "author": document.author,
        "confidential": document.confidential,
        "department": document.department,
        "title": document.title,
    }
    try:
        # Permit write: the document instance and its `parent` tuple, the facts ReBAC reads.
        await permit.api.resource_instances.create(
            {
                "key": document.document_id,
                "resource": DOCUMENT,
                "tenant": TENANT,
                "attributes": attributes,
            }
        )
    except PermitAlreadyExistsError:
        await permit.api.resource_instances.update(instance, {"attributes": attributes})

    parent = f"{DEPARTMENT}:{document.department}"
    tuples = await permit.api.relationship_tuples.list(
        object_key=instance, relation_key=PARENT, tenant_key=TENANT, per_page=PAGE_SIZE
    )
    # A file whose department changed keeps its ID: drop the tuple from the old department.
    for stale in (t for t in tuples if t.subject != parent):
        await permit.api.relationship_tuples.delete(
            {"subject": stale.subject, "relation": PARENT, "object": instance}
        )
    if all(t.subject != parent for t in tuples):
        await permit.api.relationship_tuples.create(
            {"subject": parent, "relation": PARENT, "object": instance, "tenant": TENANT}
        )


async def remove_from_permit(permit: Permit, document_id: str) -> None:
    """Deletes the document instance, and with it its relationship tuples."""
    try:
        # Permit write: deleting the instance deletes its tuples too.
        await permit.api.resource_instances.delete(f"{DOCUMENT}:{document_id}")
    except PermitNotFoundError:
        logger.info("%s:%s was not in Permit", DOCUMENT, document_id)


async def permit_document_ids(permit: Permit) -> set[str]:
    """The keys of every `document` instance in Permit."""
    keys: set[str] = set()
    page = 1
    while True:
        instances = await permit.api.resource_instances.list(
            page=page, per_page=PAGE_SIZE, tenant_key=TENANT, resource_key=DOCUMENT
        )
        keys.update(instance.key for instance in instances)
        if len(instances) < PAGE_SIZE:
            return keys
        page += 1


async def sync_file(permit: Permit | None, store: DocumentStore, path: Path, docs_dir: Path) -> str:
    """Syncs one file to MongoDB (text and embedding) and to Permit (instance and parent).

    With `permit` None (setup's `SKIP_PERMIT_SETUP`), only to MongoDB.

    Returns:
        The document's ID.

    Raises:
        DocumentError: The file's department is unknown; nothing was written.
    """
    document = load_document(path, docs_dir)
    embedded = await asyncio.to_thread(store.upsert, document)
    if permit is not None:
        await sync_to_permit(permit, document)
    change = "stored and embedded" if embedded else "unchanged in MongoDB"
    where = "not synced to Permit" if permit is None else "synced to Permit"
    logger.info("%s (%s): %s, %s", document.document_id, path.name, change, where)
    return document.document_id


async def remove_document(permit: Permit | None, store: DocumentStore, document_id: str) -> None:
    """Removes a document from MongoDB and, unless `permit` is None, from Permit."""
    await asyncio.to_thread(store.delete, document_id)
    if permit is None:
        logger.info("%s removed from MongoDB", document_id)
        return
    await remove_from_permit(permit, document_id)
    logger.info("%s removed from MongoDB and Permit", document_id)


async def sync_documents(permit: Permit | None, store: DocumentStore, docs_dir: Path) -> list[str]:
    """Syncs every file under `docs_dir`, then removes the documents whose file is gone.

    A file with an unknown department is skipped and logged. With `permit` None, only MongoDB is
    synced.

    Returns:
        The IDs of the documents synced.
    """
    synced: list[str] = []
    for path in markdown_files(docs_dir):
        try:
            synced.append(await sync_file(permit, store, path, docs_dir))
        except DocumentError as error:
            logger.error("Skipped: %s", error)
    known = await asyncio.to_thread(store.document_ids)
    if permit is not None:
        known |= await permit_document_ids(permit)
    for document_id in sorted(known - set(synced)):
        await remove_document(permit, store, document_id)
    logger.info("Synced %d documents from %s", len(synced), docs_dir)
    return synced


async def main() -> None:
    """Runs `sync_documents` with the settings' MongoDB, Permit environment and `docs/`."""
    settings = get_settings()
    mongo: MongoClient[dict[str, Any]] = MongoClient(settings.mongodb_uri.get_secret_value())
    try:
        store = DocumentStore(documents_collection(mongo), create_embedding_model(settings))
        await asyncio.to_thread(store.ensure_indexes)
        await sync_documents(create_permit(settings), store, settings.docs_dir)
    finally:
        mongo.close()


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    asyncio.run(main())
