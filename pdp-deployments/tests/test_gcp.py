from typing import Any

import pytest

from tests.manifests import load_yaml

# Cloud Run rejects a startup probe that can run longer than this.
CLOUD_RUN_MAX_STARTUP_SECONDS = 240


@pytest.fixture(scope="module")
def service() -> dict[str, Any]:
    return load_yaml("gcp/cloud-run.yaml")


@pytest.fixture(scope="module")
def container(service: dict[str, Any]) -> dict[str, Any]:
    (container,) = service["spec"]["template"]["spec"]["containers"]
    return container


def test_annotations_keep_cpu_allocated_and_one_instance_warm(service: dict[str, Any]) -> None:
    annotations = service["spec"]["template"]["metadata"]["annotations"]
    assert annotations["run.googleapis.com/cpu-throttling"] == "false"
    assert annotations["autoscaling.knative.dev/minScale"] == "1"
    assert all(isinstance(value, str) for value in annotations.values())


def test_the_container_serves_on_the_pdp_port(container: dict[str, Any]) -> None:
    assert [port["containerPort"] for port in container["ports"]] == [7000]


def test_the_key_comes_from_secret_manager(container: dict[str, Any]) -> None:
    (variable,) = [env for env in container["env"] if env["name"] == "PDP_API_KEY"]
    assert variable["valueFrom"]["secretKeyRef"] == {"name": "permit-pdp-api-key", "key": "latest"}


def test_the_startup_probe_fits_cloud_run_limits(container: dict[str, Any]) -> None:
    probe = container["startupProbe"]
    longest = (
        probe.get("initialDelaySeconds", 0) + probe["periodSeconds"] * probe["failureThreshold"]
    )
    assert probe["httpGet"] == {"path": "/ready", "port": 7000}
    assert longest <= CLOUD_RUN_MAX_STARTUP_SECONDS
