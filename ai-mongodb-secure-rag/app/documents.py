"""The Markdown files in `docs/`, and the IDs they have in MongoDB and in Permit."""

import hashlib
from dataclasses import dataclass
from pathlib import Path

import frontmatter

DEPARTMENTS = {
    "engineering": "Engineering Department",
    "marketing": "Marketing Department",
    "finance": "Finance Department",
}
MARKDOWN_SUFFIXES = (".md", ".markdown")


class DocumentError(ValueError):
    """A file in `docs/` that can't be synced, and why."""


@dataclass(frozen=True)
class Document:
    """One Markdown file: its frontmatter, its text, and the ID derived from its path."""

    document_id: str
    filename: str
    department: str
    author: str
    confidential: bool
    title: str
    content: str

    @property
    def content_hash(self) -> str:
        """A hash of the text, so the sync skips files that have not changed."""
        return hashlib.sha256(self.content.encode()).hexdigest()


def is_markdown(path: Path) -> bool:
    """Whether the sync handles this file."""
    return path.suffix.lower() in MARKDOWN_SUFFIXES


def document_id(path: Path, docs_dir: Path) -> str:
    """The file's ID: its name and a hash of `docs/<department>/<file>`: `budget_2024_986f89f7`.

    The same file gets the same ID on every machine, so the IDs in Permit and in MongoDB match.
    """
    relative = path.resolve().relative_to(docs_dir.resolve()).as_posix()
    # MD5 only shortens the path into an ID; nothing relies on it being hard to forge.
    digest = hashlib.md5(f"docs/{relative}".lower().encode(), usedforsecurity=False).hexdigest()
    return f"{path.stem}_{digest[:8]}"


def load_document(path: Path, docs_dir: Path) -> Document:
    """Reads one file. The department comes from the frontmatter, or else from the folder name.

    Raises:
        DocumentError: The department is not one of `DEPARTMENTS`.
    """
    post = frontmatter.load(str(path))
    metadata = post.metadata
    department = str(metadata.get("department") or path.parent.name).lower()
    if department not in DEPARTMENTS:
        known = ", ".join(DEPARTMENTS)
        msg = f"{path}: department {department!r} is not one of {known}"
        raise DocumentError(msg)
    return Document(
        document_id=document_id(path, docs_dir),
        filename=path.name,
        department=department,
        author=str(metadata.get("author", "unknown")),
        confidential=bool(metadata.get("confidential", False)),
        title=str(metadata.get("title", path.stem)),
        content=post.content,
    )


def markdown_files(docs_dir: Path) -> list[Path]:
    """Every Markdown file under `docs_dir`, in a stable order."""
    return sorted(path for path in docs_dir.rglob("*") if path.is_file() and is_markdown(path))
