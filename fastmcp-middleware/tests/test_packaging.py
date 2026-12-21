import tomllib
from pathlib import Path

from trove_classifiers import classifiers

PYPROJECT = Path(__file__).parents[1] / "pyproject.toml"


def test_pypi_accepts_every_classifier() -> None:
    """PyPI refuses an upload that has a classifier it doesn't know."""
    project = tomllib.loads(PYPROJECT.read_text(encoding="utf-8"))["project"]

    assert set(project["classifiers"]) - classifiers == set()
