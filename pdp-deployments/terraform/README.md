# Deploy the PDP with Terraform

Installs Permit's PDP Helm chart (`pdp` `0.0.6` from `https://permitio.github.io/PDP`) with the
Terraform Helm provider (`hashicorp/helm` `3.3.0`, pinned in `.terraform.lock.hcl`). The chart creates a
Deployment, a Service and a Secret, all named `permitio-pdp...`, in the `pdp` namespace, which the
release creates.

| File              | What it holds                                                                    |
| ----------------- | -------------------------------------------------------------------------------- |
| `versions.tf`     | Terraform and provider versions                                                  |
| `providers.tf`    | The Helm provider, reading the cluster connection from your kubeconfig           |
| `variables.tf`    | `permit_api_key` (sensitive, required), `control_plane_url`, `kubeconfig_path`, `kube_context`, `namespace`, `pdp_image_tag` |
| `main.tf`         | The `helm_release`; the API key goes to the chart through `set_sensitive`         |
| `outputs.tf`      | `pdp_url`, the PDP's address inside the cluster                                  |
| `tests/`          | `terraform test` checks, run against a mocked Helm provider                      |

## Prerequisites

- Terraform 1.10 or later.
- A Kubernetes cluster in your kubeconfig (`~/.kube/config` unless you set `kubeconfig_path`).
- An environment API key from Permit (Settings > API Keys).

## Install

```bash
git clone https://github.com/permitio/examples
cd examples/pdp-deployments/terraform
terraform init
export TF_VAR_permit_api_key='<YOUR_PERMIT_API_KEY>'
terraform plan
terraform apply
```

The plan shows one resource to add, `helm_release.pdp`. To deploy to a context other than your
kubeconfig's current one, add `-var kube_context=<context>` to `plan` and `apply`. The PDP fetches
its policy from `https://api.permit.io`; for another Permit API, such as a self-hosted one, add
`-var control_plane_url=<url>`.

The key never goes into a `.tf` file, but Terraform keeps it in its state, as it does every value it
manages. For a shared setup, keep the state in an encrypted backend.

## Check it

```bash
kubectl port-forward -n pdp svc/permitio-pdp 7766:7766
curl http://localhost:7766/health
```

A healthy PDP answers HTTP `200` with `"status": "ok"`. `terraform output pdp_url` prints the
address to give your SDK inside the cluster: `http://permitio-pdp.pdp.svc.cluster.local:7766`.

## Remove it

```bash
terraform destroy
kubectl delete namespace pdp
```

`terraform destroy` removes the Helm release. The namespace the release created stays until you
delete it.

## Tests

```bash
terraform init
terraform test
```

The tests use a mocked Helm provider, so they need no cluster and no API key.
