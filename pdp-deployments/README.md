# PDP deployments

Ways to run Permit's policy decision point (PDP), the container your application sends permission
checks to. Every example runs `permitio/pdp-v2:0.9.17` and connects it to the Permit environment
whose API key it gets.

| Folder                             | Where it runs                     | What it uses                                                    |
| ---------------------------------- | --------------------------------- | --------------------------------------------------------------- |
| [docker-compose](docker-compose)   | One host, or next to a local app  | Docker Compose, a health check, the key from `.env`             |
| [kubernetes](kubernetes)           | Any Kubernetes cluster            | Plain Deployment, Service and Secret manifests                  |
| [helm](helm)                       | Any Kubernetes cluster            | Permit's `pdp` Helm chart 0.0.6 with a values file              |
| [terraform](terraform)             | Any Kubernetes cluster            | Terraform with the Helm provider 3.3.0, the key as a sensitive variable |
| [pulumi](pulumi)                   | Any Kubernetes cluster            | A Pulumi Python program (Python 3.13, uv) that installs the chart |
| [aws](aws)                         | AWS ECS on Fargate                | A task definition, the key from Secrets Manager                 |
| [gcp](gcp)                         | Google Cloud Run                  | A service YAML for `gcloud`, the key from Secret Manager        |

Each folder's README has the steps. All of them need an environment API key from Permit (Settings >
API Keys). None of them puts the key in a file that you would commit: the examples read it from an
env file, a Kubernetes Secret, a sensitive Terraform variable, a Pulumi secret, AWS Secrets Manager or
GCP Secret Manager.

## The PDP's ports and health check

- The PDP API, which the SDKs call, listens on container port `7000`. The Helm chart's Service
  publishes it on `7766`, the raw Kubernetes Service on `80`, Compose on `127.0.0.1:7766`.
- `/health`, `/healthy` and `/ready` answer `200` with `"status": "ok"` once the PDP has its policy
  and its policy engine is up, and `503` before that. They need no API key.
- Anyone who can reach the PDP can send it permission checks, so keep it on a private network.

## Checks

`.github/workflows/pdp-deployments.yaml` runs these on every change to this folder. To run them
locally:

```bash
uv sync && uv run ruff format --check . && uv run ruff check . && uv run ty check && uv run pytest
(cd pulumi && uv sync && uv run ruff format --check . && uv run ruff check . && uv run ty check && uv run pytest)
(cd terraform && terraform init -backend=false && terraform validate && terraform test)
kubeconform -strict -summary kubernetes/
```

- The tests at the folder root (`tests/`) parse the Kubernetes, ECS, Cloud Run, Compose and Helm
  files: every file pins the same PDP tag, the ECS file is valid `register-task-definition` input,
  the probes call the PDP's health paths, and the API key always comes from a secret.
- `pulumi/tests/` run the Pulumi program against Pulumi's mocks, and `terraform/tests/` run the
  Terraform configuration against a mocked Helm provider, so neither needs a cluster or a key.
- CI also renders the Helm chart with `helm/values.yaml` and validates the output with kubeconform.

### Check a running PDP

`tests/test_live_pdp.py` checks a PDP that one of the examples runs: the health paths, that
`/allowed` refuses a missing or wrong key, and the decisions of a small policy. It writes that
policy (resource `document`, roles `reader` and `editor`, users `jane` and `bob` in tenant
`default`) into the environment the key belongs to, so use a test environment. Without `PDP_URL` the
test is skipped.

```bash
export PERMIT_API_KEY='<YOUR_PERMIT_API_KEY>'
PDP_URL=http://localhost:7766 uv run pytest tests/test_live_pdp.py
```

Set `PERMIT_API_URL` too if your environment is not on `https://api.permit.io`. For a PDP in
Kubernetes, port-forward its Service first, as each folder's README shows.

## License

Apache 2.0. See [LICENSE](LICENSE).
