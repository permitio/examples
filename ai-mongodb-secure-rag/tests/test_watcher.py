import asyncio
import logging
from pathlib import Path

import pytest
from permit.exceptions import PermitConnectionError
from watchdog.events import (
    DirCreatedEvent,
    FileCreatedEvent,
    FileModifiedEvent,
    FileMovedEvent,
    FileOpenedEvent,
)

from app.documents import document_id
from tests.fakes import FakePermit, FakeStore, as_permit, as_store
from watcher.main import QueueingHandler, apply_change


def write(docs: Path, relative: str, text: str) -> Path:
    path = docs / relative
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)
    return path


async def test_new_file_is_synced_and_deleted_file_removed(tmp_path: Path):
    permit, store = FakePermit(), FakeStore()
    path = write(tmp_path, "finance/q3.md", "# Q3")
    key = document_id(path, tmp_path)

    await apply_change(as_permit(permit), as_store(store), path, tmp_path)
    assert store.document_ids() == {key}
    assert f"document:{key}" in permit.state.instances

    path.unlink()
    await apply_change(as_permit(permit), as_store(store), path, tmp_path)
    assert store.document_ids() == set()
    assert f"document:{key}" not in permit.state.instances


async def test_failures_are_logged_and_the_watcher_goes_on(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
):
    permit, store = FakePermit(), FakeStore()
    bad = write(tmp_path, "legal/contract.md", "# Contract")
    good = write(tmp_path, "finance/q3.md", "# Q3")
    with caplog.at_level(logging.ERROR):
        await apply_change(as_permit(permit), as_store(store), bad, tmp_path)
    assert "legal" in caplog.text

    permit.api.resource_instances.create = _refuse
    with caplog.at_level(logging.ERROR):
        await apply_change(as_permit(permit), as_store(store), good, tmp_path)
    assert "PDP down" in caplog.text


async def _refuse(data: object) -> None:
    raise PermitConnectionError("PDP down")


async def test_a_file_name_the_sdk_refuses_as_a_key_is_logged(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
):
    permit, store = FakePermit(), FakeStore()
    permit.api.resource_instances.delete = _refuse_key
    with caplog.at_level(logging.ERROR):
        await apply_change(
            as_permit(permit), as_store(store), tmp_path / "finance" / "50%.md", tmp_path
        )
    assert "must not contain" in caplog.text


async def _refuse_key(instance_key: str) -> None:
    msg = f"instance_key must not contain '%': {instance_key}"
    raise ValueError(msg)


async def test_handler_queues_markdown_files_only(tmp_path: Path):
    queue: asyncio.Queue[Path] = asyncio.Queue()
    handler = QueueingHandler(asyncio.get_running_loop(), queue)
    handler.dispatch(FileCreatedEvent(str(tmp_path / "a.md")))
    handler.dispatch(FileModifiedEvent(str(tmp_path / "notes.txt")))
    handler.dispatch(DirCreatedEvent(str(tmp_path / "dir.md")))
    handler.dispatch(FileOpenedEvent(str(tmp_path / "b.md")))
    handler.dispatch(FileMovedEvent(str(tmp_path / "c.md"), str(tmp_path / "d.md")))
    await asyncio.sleep(0)
    queued = [queue.get_nowait().name for _ in range(queue.qsize())]
    assert queued == ["a.md", "c.md", "d.md"]
