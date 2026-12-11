import re
from pathlib import Path

import pytest

from tests.manifests import PDP_IMAGE, ROOT, compose_pdp_tag, load_json, load_yaml

IMAGE_REFERENCE = re.compile(re.escape(PDP_IMAGE) + r":([A-Za-z0-9._-]+)")
SKIPPED_DIRECTORIES = {".venv", ".terraform", ".pytest_cache", ".ruff_cache", "__pycache__"}
TEXT_SUFFIXES = {".md", ".yaml", ".yml", ".json", ".tf", ".py"}


def text_files() -> list[Path]:
    return [
        path
        for path in ROOT.rglob("*")
        if path.is_file()
        and path.suffix in TEXT_SUFFIXES
        and not SKIPPED_DIRECTORIES.intersection(path.relative_to(ROOT).parts)
    ]


def test_the_compose_tag_is_a_release_not_latest() -> None:
    assert re.fullmatch(r"\d+\.\d+\.\d+", compose_pdp_tag())


def test_every_image_reference_uses_the_compose_tag() -> None:
    tag = compose_pdp_tag()
    mismatches = {
        f"{path.relative_to(ROOT)}: {match.group(0)}"
        for path in text_files()
        for match in IMAGE_REFERENCE.finditer(path.read_text())
        if match.group(1) != tag
    }
    assert not mismatches


def test_the_scan_finds_the_image_in_every_deployment() -> None:
    files_with_image = {
        str(path.relative_to(ROOT))
        for path in text_files()
        if IMAGE_REFERENCE.search(path.read_text())
    }
    assert {
        "docker-compose/docker-compose.yml",
        "kubernetes/deployment.yaml",
        "aws/ecs-task-definition.json",
        "gcp/cloud-run.yaml",
    } <= files_with_image


@pytest.mark.parametrize(
    ("relative_path", "pattern"),
    [
        ("terraform/variables.tf", r'variable "pdp_image_tag" \{[^}]*default\s*=\s*"([^"]+)"'),
        ("pulumi/pdp.py", r'PDP_IMAGE_TAG = "([^"]+)"'),
        ("terraform/tests/pdp.tftest.hcl", r'"pdp\.image\.tag" && s\.value == "([^"]+)"'),
    ],
)
def test_tags_set_apart_from_the_image_name_match(relative_path: str, pattern: str) -> None:
    match = re.search(pattern, (ROOT / relative_path).read_text())
    assert match is not None
    assert match.group(1) == compose_pdp_tag()


def test_helm_values_pin_the_image() -> None:
    image = load_yaml("helm/values.yaml")["pdp"]["image"]
    assert image == {
        "repository": PDP_IMAGE,
        "tag": compose_pdp_tag(),
        "pullPolicy": "IfNotPresent",
    }


def test_ecs_and_cloud_run_run_the_compose_tag() -> None:
    tag = compose_pdp_tag()
    ecs_image = load_json("aws/ecs-task-definition.json")["containerDefinitions"][0]["image"]
    cloud_run = load_yaml("gcp/cloud-run.yaml")["spec"]["template"]["spec"]["containers"][0]
    assert ecs_image == f"{PDP_IMAGE}:{tag}"
    assert cloud_run["image"] == f"{PDP_IMAGE}:{tag}"
