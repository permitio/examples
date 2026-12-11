"""Install Permit's PDP on the cluster in the current kubeconfig context."""

import pulumi

from pdp import cluster_url, deploy_pdp

config = pulumi.Config()
namespace = config.get("namespace") or "pdp"

deploy_pdp(config.require_secret("apiKey"), namespace)
pulumi.export("pdp_url", cluster_url(namespace))
