from pathlib import Path

import pytest

from app.config import EXAMPLE_DIR
from app.documents import DocumentError, document_id, load_document, markdown_files

DOCS = EXAMPLE_DIR / "docs"


def test_ids_are_the_ones_the_docs_page_shows():
    ids = {load_document(path, DOCS).document_id for path in markdown_files(DOCS)}
    assert {
        "api_design_546b025f",
        "budget_2024_986f89f7",
        "marketing_plan_f5230544",
        "product_roadmap_98e953e2",
    } <= ids
    assert len(ids) == 6


def test_id_ignores_where_docs_dir_lives(tmp_path: Path):
    file = tmp_path / "finance" / "budget_2024.md"
    assert document_id(file, tmp_path) == "budget_2024_986f89f7"


def test_frontmatter_is_read(tmp_path: Path):
    file = tmp_path / "finance" / "q1.md"
    file.parent.mkdir()
    file.write_text("---\ndepartment: Finance\nauthor: emma\nconfidential: true\n---\n# Q1\n")
    document = load_document(file, tmp_path)
    assert document.department == "finance"
    assert document.author == "emma"
    assert document.confidential is True
    assert document.title == "q1"
    assert document.content == "# Q1"


def test_department_falls_back_to_the_folder(tmp_path: Path):
    file = tmp_path / "marketing" / "plan.md"
    file.parent.mkdir()
    file.write_text("# Plan\n")
    document = load_document(file, tmp_path)
    assert document.department == "marketing"
    assert document.author == "unknown"
    assert document.confidential is False


def test_unknown_department_is_refused(tmp_path: Path):
    file = tmp_path / "legal" / "contract.md"
    file.parent.mkdir()
    file.write_text("# Contract\n")
    with pytest.raises(DocumentError, match="'legal'"):
        load_document(file, tmp_path)


def test_only_markdown_files_are_listed(tmp_path: Path):
    (tmp_path / "finance").mkdir()
    for name in ("a.md", "b.markdown", "c.txt", "d.MD"):
        (tmp_path / "finance" / name).write_text("x")
    assert [path.name for path in markdown_files(tmp_path)] == ["a.md", "b.markdown", "d.MD"]


def test_content_hash_follows_the_text(tmp_path: Path):
    file = tmp_path / "finance" / "x.md"
    file.parent.mkdir()
    file.write_text("one")
    first = load_document(file, tmp_path).content_hash
    file.write_text("two")
    assert load_document(file, tmp_path).content_hash != first
