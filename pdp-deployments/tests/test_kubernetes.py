from typing import Any

import pytest

from tests.manifests import load_yaml


@pytest.fixture(scope="module")
def deployment() -> dict[str, Any]:
    return load_yaml("kubernetes/deployment.yaml")


@pytest.fixture(scope="module")
def container(deployment: dict[str, Any]) -> dict[str, Any]:
    containers = deployment["spec"]["template"]["spec"]["containers"]
    assert len(containers) == 1
    return containers[0]


@pytest.mark.parametrize("name", ["deployment", "service", "secret"])
def test_manifests_leave_the_namespace_to_kubectl(name: str) -> None:
    assert "namespace" not in load_yaml(f"kubernetes/{name}.yaml")["metadata"]


def test_the_secret_holds_a_placeholder_not_a_key() -> None:
    secret = load_yaml("kubernetes/secret.yaml")
    assert "data" not in secret
    assert secret["stringData"] == {"PDP_API_KEY": "<YOUR_PERMIT_API_KEY>"}


def test_the_container_reads_the_key_from_the_secret(container: dict[str, Any]) -> None:
    secret = load_yaml("kubernetes/secret.yaml")
    env = {variable["name"]: variable for variable in container["env"]}
    reference = env["PDP_API_KEY"]["valueFrom"]["secretKeyRef"]
    assert reference["name"] == secret["metadata"]["name"]
    assert reference["key"] in secret["stringData"]
    assert "value" not in env["PDP_API_KEY"]


def test_the_service_reaches_the_pdp_port(
    deployment: dict[str, Any], container: dict[str, Any]
) -> None:
    service = load_yaml("kubernetes/service.yaml")
    pod_labels = deployment["spec"]["template"]["metadata"]["labels"]
    assert service["spec"]["selector"].items() <= pod_labels.items()
    assert deployment["spec"]["selector"]["matchLabels"].items() <= pod_labels.items()
    ports = {port["name"]: port["containerPort"] for port in container["ports"]}
    (service_port,) = service["spec"]["ports"]
    assert service_port["port"] == 80
    assert ports[service_port["targetPort"]] == 7000


@pytest.mark.parametrize(
    ("probe", "path"),
    [("startupProbe", "/ready"), ("livenessProbe", "/health"), ("readinessProbe", "/healthy")],
)
def test_probes_call_the_pdp_health_paths(container: dict[str, Any], probe: str, path: str) -> None:
    ports = {port["name"]: port["containerPort"] for port in container["ports"]}
    http_get = container[probe]["httpGet"]
    assert http_get["path"] == path
    assert ports[http_get["port"]] == 7000


def test_the_pdp_runs_without_root_or_extra_privileges(
    deployment: dict[str, Any], container: dict[str, Any]
) -> None:
    assert deployment["spec"]["template"]["spec"]["securityContext"]["runAsNonRoot"] is True
    assert container["securityContext"]["allowPrivilegeEscalation"] is False
    assert container["securityContext"]["capabilities"]["drop"] == ["ALL"]


def test_the_pod_sets_the_image_users_numeric_uid(deployment: dict[str, Any]) -> None:
    # The image's USER is the name "permit": with runAsNonRoot and no numeric runAsUser, the
    # kubelet refuses to start the container ("image has non-numeric user").
    pod_security = deployment["spec"]["template"]["spec"]["securityContext"]
    assert pod_security["runAsUser"] == 1000
    assert pod_security["runAsGroup"] == 1001


def test_the_container_has_memory_bounds(container: dict[str, Any]) -> None:
    assert container["resources"]["requests"]["memory"]
    assert container["resources"]["limits"]["memory"]
