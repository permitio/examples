import asyncio
from collections.abc import Mapping
from typing import Any

import pulumi
import pytest


class Mocks(pulumi.runtime.Mocks):
    """Returns each resource's inputs as its outputs, so the tests can read what was declared."""

    def new_resource(self, args: pulumi.runtime.MockResourceArgs) -> tuple[str, dict[str, Any]]:
        return f"{args.name}-id", args.inputs

    def call(self, args: pulumi.runtime.MockCallArgs) -> tuple[dict[str, Any], None]:
        return {}, None


# Pulumi's mock runtime looks the event loop up with get_event_loop(), which warns when there is
# none, so the tests give it one.
asyncio.set_event_loop(asyncio.new_event_loop())
pulumi.runtime.set_mocks(Mocks(), preview=False)

# The program's module creates resources, so it is imported after the mocks are in place.
from pdp import cluster_url, deploy_pdp  # noqa: E402


@pulumi.runtime.test
def test_release_installs_the_pinned_chart_from_the_pdp_repository() -> pulumi.Output[None]:
    release = deploy_pdp("test-environment-key", "pdp")

    def check(args: list[Any]) -> None:
        name, chart, version, namespace, repository_opts = args
        assert name == "pdp"
        assert chart == "pdp"
        assert version == "0.0.6"
        assert namespace == "pdp"
        assert repository_opts["repo"] == "https://permitio.github.io/PDP"

    return pulumi.Output.all(
        release.name, release.chart, release.version, release.namespace, release.repository_opts
    ).apply(check)


@pulumi.runtime.test
def test_release_passes_the_key_and_pins_the_image() -> pulumi.Output[None]:
    release = deploy_pdp("test-environment-key", "pdp")

    def check(values: Mapping[str, Any] | None) -> None:
        assert values is not None
        assert values["pdp"]["ApiKey"] == "test-environment-key"
        assert values["pdp"]["image"] == {"tag": "0.9.16", "pullPolicy": "IfNotPresent"}
        assert values["pdp"]["port"] == 7766
        assert values["pdp"]["pdpEnvs"] == [
            {"name": "PDP_CONTROL_PLANE", "value": "https://api.permit.io"}
        ]

    return release.values.apply(check)


@pulumi.runtime.test
def test_release_passes_another_control_plane() -> pulumi.Output[None]:
    release = deploy_pdp("test-environment-key", "pdp", "http://permit.internal:8000")

    def check(values: Mapping[str, Any] | None) -> None:
        assert values is not None
        assert values["pdp"]["pdpEnvs"] == [
            {"name": "PDP_CONTROL_PLANE", "value": "http://permit.internal:8000"}
        ]

    return release.values.apply(check)


@pulumi.runtime.test
def test_a_secret_key_stays_secret_in_the_release_values() -> pulumi.Output[None]:
    release = deploy_pdp(pulumi.Output.secret("test-environment-key"), "pdp")

    def check(is_secret: bool) -> None:
        assert is_secret

    return pulumi.Output.from_input(release.values.is_secret()).apply(check)


@pytest.mark.parametrize(
    ("namespace", "url"),
    [
        ("pdp", "http://permitio-pdp.pdp.svc.cluster.local:7766"),
        ("authz", "http://permitio-pdp.authz.svc.cluster.local:7766"),
    ],
)
def test_cluster_url_follows_the_namespace(namespace: str, url: str) -> None:
    assert cluster_url(namespace) == url
