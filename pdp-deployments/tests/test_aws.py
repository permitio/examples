import copy
from typing import Any

import pytest
from botocore.session import get_session
from botocore.validate import ParamValidator

from tests.manifests import load_json


@pytest.fixture(scope="module")
def task_definition() -> dict[str, Any]:
    return load_json("aws/ecs-task-definition.json")


def register_errors(task_definition: dict[str, Any]) -> str:
    """Return what the AWS CLI would reject in this register-task-definition input."""
    model = get_session().get_service_model("ecs").operation_model("RegisterTaskDefinition")
    report = ParamValidator().validate(task_definition, model.input_shape)
    return report.generate_report()


def test_the_file_is_valid_register_task_definition_input(
    task_definition: dict[str, Any],
) -> None:
    assert register_errors(task_definition) == ""


@pytest.mark.parametrize(
    "described_only_field",
    ["taskDefinitionArn", "revision", "status", "registeredAt", "requiresAttributes"],
)
def test_fields_from_describe_task_definition_are_rejected(
    task_definition: dict[str, Any], described_only_field: str
) -> None:
    with_extra_field = copy.deepcopy(task_definition)
    with_extra_field[described_only_field] = "x"
    assert described_only_field in register_errors(with_extra_field)


def test_the_task_runs_on_fargate(task_definition: dict[str, Any]) -> None:
    assert task_definition["requiresCompatibilities"] == ["FARGATE"]
    assert task_definition["networkMode"] == "awsvpc"


def test_the_key_comes_from_secrets_manager(task_definition: dict[str, Any]) -> None:
    (container,) = task_definition["containerDefinitions"]
    secrets = {secret["name"]: secret["valueFrom"] for secret in container["secrets"]}
    assert secrets["PDP_API_KEY"].startswith("arn:aws:secretsmanager:")
    assert all(variable["name"] != "PDP_API_KEY" for variable in container.get("environment", []))


def test_the_container_exposes_and_checks_the_pdp_port(task_definition: dict[str, Any]) -> None:
    (container,) = task_definition["containerDefinitions"]
    assert [mapping["containerPort"] for mapping in container["portMappings"]] == [7000]
    assert "http://127.0.0.1:7000/healthy" in container["healthCheck"]["command"]
