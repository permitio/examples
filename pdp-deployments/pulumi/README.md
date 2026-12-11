# Deploy the PDP with Pulumi

A Pulumi Python program that creates a `pdp` namespace and installs Permit's PDP Helm chart (`pdp`
`0.0.6` from `https://permitio.github.io/PDP`) into it as a release named `pdp`, with the image
pinned to `permitio/pdp-v2:0.9.16`. The chart creates a Deployment, a Service and a Secret, all
named `permitio-pdp...`.

| File             | What it holds                                                               |
| ---------------- | --------------------------------------------------------------------------- |
| `Pulumi.yaml`    | The project: Python, with uv managing the virtual environment              |
| `__main__.py`    | Reads the `apiKey`, `namespace` and `controlPlane` config values and calls `deploy_pdp` |
| `pdp.py`         | `deploy_pdp`: the namespace and the Helm release                            |
| `pyproject.toml` | Python 3.13, `pulumi` 3.279.0, `pulumi-kubernetes` 4.35.1, locked in `uv.lock` |
| `tests/`         | pytest checks, run against Pulumi's mocks                                   |

## Prerequisites

- The [Pulumi CLI](https://www.pulumi.com/docs/iac/download-install/) and
  [uv](https://docs.astral.sh/uv/getting-started/installation/). Pulumi runs the program with uv,
  which installs Python 3.13 and the locked dependencies on the first run.
- A Kubernetes cluster in your kubeconfig's current context. To use another context, run
  `pulumi config set kubernetes:context <context>`.
- An environment API key from Permit (Settings > API Keys).

## Install

```bash
git clone https://github.com/permitio/examples
cd examples/pdp-deployments/pulumi
pulumi stack init dev
pulumi config set --secret apiKey '<YOUR_PERMIT_API_KEY>'
pulumi up
```

`pulumi stack init` asks you to log in first if you haven't; `pulumi login --local` keeps the state
on your machine. `pulumi config set --secret` stores the key encrypted in `Pulumi.dev.yaml`. To
install into another namespace, run `pulumi config set namespace <name>` before `pulumi up`. The PDP
fetches its policy from `https://api.permit.io`; for another Permit API, such as a self-hosted one,
run `pulumi config set controlPlane <url>`.

## Check it

```bash
kubectl port-forward -n pdp svc/permitio-pdp 7766:7766
curl http://localhost:7766/health
```

A healthy PDP answers HTTP `200` with `"status": "ok"`. `pulumi stack output pdp_url` prints the
address to give your SDK inside the cluster: `http://permitio-pdp.pdp.svc.cluster.local:7766`.

## Remove it

```bash
pulumi destroy
```

## Development

```bash
uv sync
uv run ruff format --check . && uv run ruff check . && uv run ty check
uv run pytest
```
