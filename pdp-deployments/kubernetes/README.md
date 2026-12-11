# Deploy the PDP with Kubernetes manifests

Three plain manifests, no Helm:

| File              | Resource   | Name                  | What it does                                                                     |
| ----------------- | ---------- | --------------------- | -------------------------------------------------------------------------------- |
| `deployment.yaml` | Deployment | `permitio-pdp`        | One replica of `permitio/pdp-v2:0.9.16`, non-root (uid 1000), with startup, liveness and readiness probes on port `7000` |
| `service.yaml`    | Service    | `permitio-pdp`        | Listens on port `80` and forwards to container port `7000`                       |
| `secret.yaml`     | Secret     | `permitio-pdp-secret` | Holds the environment API key in the `PDP_API_KEY` field                         |

The manifests set no namespace: `kubectl` creates them in the namespace you pass with `-n`.

## Deploy

1. Copy this folder, or clone it:

   ```bash
   git clone https://github.com/permitio/examples
   cd examples/pdp-deployments/kubernetes
   ```

2. In `secret.yaml`, replace `<YOUR_PERMIT_API_KEY>` with your environment API key, as plain
   text (the manifest uses `stringData`, so Kubernetes encodes it). Don't commit the edited file.
3. Create a namespace and apply the three files:

   ```bash
   kubectl create namespace permit-pdp
   kubectl apply -n permit-pdp -f .
   ```

4. Wait for the PDP to become available. Its startup probe gives it up to two minutes to load its
   policy:

   ```bash
   kubectl wait -n permit-pdp --for=condition=available --timeout=300s deployment/permitio-pdp
   ```

## Check it

```bash
kubectl port-forward -n permit-pdp svc/permitio-pdp 7766:80
curl http://localhost:7766/health
```

A healthy PDP answers HTTP `200` with `"status": "ok"`.

## Connect to the PDP

Inside the cluster the PDP is at `http://permitio-pdp.<namespace>.svc.cluster.local` (port `80`).
Set that URL as the PDP URL in your SDK. To reach it from outside the cluster, put a load balancer or
an ingress in front of the Service, and allow only your own services: anyone who can reach the PDP
can send it permission checks.

## Probes

The PDP serves the same health check on `/health`, `/healthy` and `/ready`. It answers `200` when
its API (Horizon) and its policy engine (OPA) are both up, `503` otherwise.

| Probe     | Path       | Settings                                                    |
| --------- | ---------- | ----------------------------------------------------------- |
| Startup   | `/ready`   | After 10 s, every 10 s, up to 12 failures before a restart |
| Liveness  | `/health`  | Every 10 s; restarts the container after 3 failures         |
| Readiness | `/healthy` | Every 10 s; takes the pod out of the Service after 3 failures |
