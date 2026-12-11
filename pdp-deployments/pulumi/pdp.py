"""The PDP's namespace and Helm release."""

import pulumi
from pulumi_kubernetes.core.v1 import Namespace
from pulumi_kubernetes.helm.v3 import Release, ReleaseArgs, RepositoryOptsArgs

CHART_REPOSITORY = "https://permitio.github.io/PDP"
CHART_VERSION = "0.0.6"
PDP_IMAGE_TAG = "0.9.16"
SERVICE_PORT = 7766
DEFAULT_CONTROL_PLANE = "https://api.permit.io"


def deploy_pdp(
    api_key: pulumi.Input[str], namespace: str, control_plane: str = DEFAULT_CONTROL_PLANE
) -> Release:
    """Create the namespace and install the PDP chart into it as the release `pdp`.

    Args:
        api_key: The environment API key the PDP connects with. Pass it as a Pulumi secret.
        namespace: The namespace to create and install into.
        control_plane: The Permit API the PDP fetches its policy from (`PDP_CONTROL_PLANE`).

    Returns:
        The Helm release.
    """
    pdp_namespace = Namespace("pdp-namespace", metadata={"name": namespace})
    return Release(
        "pdp",
        ReleaseArgs(
            name="pdp",
            chart="pdp",
            version=CHART_VERSION,
            namespace=namespace,
            repository_opts=RepositoryOptsArgs(repo=CHART_REPOSITORY),
            values={
                "pdp": {
                    "ApiKey": api_key,
                    "image": {"tag": PDP_IMAGE_TAG, "pullPolicy": "IfNotPresent"},
                    "port": SERVICE_PORT,
                    "pdpEnvs": [{"name": "PDP_CONTROL_PLANE", "value": control_plane}],
                },
            },
        ),
        opts=pulumi.ResourceOptions(depends_on=[pdp_namespace]),
    )


def cluster_url(namespace: str) -> str:
    """Return the PDP's address inside the cluster, for an SDK's PDP URL setting."""
    return f"http://permitio-pdp.{namespace}.svc.cluster.local:{SERVICE_PORT}"
