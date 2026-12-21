"""Install Permit's PDP on the cluster in the current kubeconfig context."""

import pulumi

from pdp import DEFAULT_CONTROL_PLANE, cluster_url, deploy_pdp

config = pulumi.Config()
namespace = config.get("namespace") or "pdp"
control_plane = config.get("controlPlane") or DEFAULT_CONTROL_PLANE

deploy_pdp(config.require_secret("apiKey"), namespace, control_plane)
pulumi.export("pdp_url", cluster_url(namespace))
