"""Paths and loaders the manifest tests share."""

import json
from pathlib import Path
from typing import Any

import yaml

ROOT = Path(__file__).resolve().parents[1]
PDP_IMAGE = "permitio/pdp-v2"


def load_yaml(relative_path: str) -> Any:  # noqa: ANN401 - YAML documents have any shape
    """Load the single YAML document at a path relative to the example folder."""
    return yaml.safe_load((ROOT / relative_path).read_text())


def load_json(relative_path: str) -> Any:  # noqa: ANN401 - JSON documents have any shape
    """Load the JSON document at a path relative to the example folder."""
    return json.loads((ROOT / relative_path).read_text())


def compose_pdp_tag() -> str:
    """Return the PDP image tag the Compose file runs, the tag every other file must match."""
    image: str = load_yaml("docker-compose/docker-compose.yml")["services"]["pdp"]["image"]
    name, _, tag = image.partition(":")
    assert name == PDP_IMAGE
    return tag
