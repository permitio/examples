"""Watches `docs/` and syncs each change to MongoDB and Permit. Run: `python -m watcher.main`.

A new or edited file is stored with its embedding and gets its `document` instance and `parent`
tuple in Permit, so it is searchable, by the right users, seconds after it is saved. A deleted
file is removed from both. `setup` syncs the files that changed while the watcher was not running.
"""

import asyncio
import logging
from pathlib import Path
from typing import Any

from permit import Permit
from permit.exceptions import PermitError
from pymongo import MongoClient
from pymongo.errors import PyMongoError
from watchdog.events import FileSystemEvent, FileSystemEventHandler
from watchdog.observers import Observer

from app.authz import create_permit
from app.config import get_settings
from app.documents import document_id, is_markdown
from app.embeddings import create_embedding_model
from app.store import DocumentStore, documents_collection
from scripts.sync_documents import remove_document, sync_file

logger = logging.getLogger(__name__)

WATCHED_EVENTS = frozenset({"created", "modified", "deleted", "moved"})


class QueueingHandler(FileSystemEventHandler):
    """Hands each Markdown file event from watchdog's thread to the asyncio loop."""

    def __init__(self, loop: asyncio.AbstractEventLoop, queue: asyncio.Queue[Path]) -> None:
        self.loop = loop
        self.queue = queue

    def _enqueue(self, path: str | bytes) -> None:
        file = Path(path.decode() if isinstance(path, bytes) else path)
        if is_markdown(file):
            self.loop.call_soon_threadsafe(self.queue.put_nowait, file)

    def on_any_event(self, event: FileSystemEvent) -> None:
        """Queues the file a create, change, delete or move touched (both ends of a move)."""
        if event.is_directory or event.event_type not in WATCHED_EVENTS:
            return
        self._enqueue(event.src_path)
        if event.dest_path:
            self._enqueue(event.dest_path)


async def apply_change(permit: Permit, store: DocumentStore, path: Path, docs_dir: Path) -> None:
    """Syncs `path` if the file exists, removes its document if not. Logs, never raises."""
    try:
        if await asyncio.to_thread(path.is_file):
            await sync_file(permit, store, path, docs_dir)
        else:
            await remove_document(permit, store, document_id(path, docs_dir))
    except (ValueError, PermitError, PyMongoError, OSError) as error:
        # A ValueError is a DocumentError, or a file name the SDK refuses as a key: `50%.md`.
        logger.error("Could not sync %s: %s", path, error)


async def watch(permit: Permit, store: DocumentStore, docs_dir: Path) -> None:
    """Applies file changes under `docs_dir` one at a time, until cancelled."""
    queue: asyncio.Queue[Path] = asyncio.Queue()
    observer = Observer()
    observer.schedule(
        QueueingHandler(asyncio.get_running_loop(), queue), str(docs_dir), recursive=True
    )
    observer.start()
    logger.info("Watching %s", docs_dir)
    try:
        while True:
            path = await queue.get()
            await apply_change(permit, store, path, docs_dir)
    finally:
        observer.stop()
        observer.join()


async def main() -> None:
    """Watches the settings' `docs/` with the settings' MongoDB and Permit environment."""
    settings = get_settings()
    mongo: MongoClient[dict[str, Any]] = MongoClient(settings.mongodb_uri.get_secret_value())
    try:
        store = DocumentStore(documents_collection(mongo), create_embedding_model(settings))
        await watch(create_permit(settings), store, settings.docs_dir)
    finally:
        mongo.close()


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    asyncio.run(main())
