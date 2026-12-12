# Deploy the PDP with Helm

Installs Permit's PDP chart (`pdp`, version `0.0.6`, from `https://permitio.github.io/PDP`) with
the values in [`values.yaml`](values.yaml): image `permitio/pdp-v2:0.9.17`, one replica, the
Service on port `7766`.

The chart creates a Deployment, a Service and a Secret, all named `permitio-pdp...`, in the
release's namespace.

## Install

```bash
helm repo add permitio https://permitio.github.io/PDP
helm repo update permitio
helm install pdp permitio/pdp --version 0.0.6 \
  --namespace pdp --create-namespace \
  --values values.yaml \
  --set pdp.ApiKey="$PERMIT_API_KEY" \
  --wait
```

`PERMIT_API_KEY` holds your environment API key. Read it from your secret store rather than typing
it, so it stays out of your shell history.

### Use an existing Secret

To keep the key out of the Helm release, create the Secret yourself and point the chart at it:

```bash
kubectl create namespace pdp
kubectl create secret generic permitio-pdp-api-key -n pdp --from-literal=PDP_API_KEY="$PERMIT_API_KEY"
helm install pdp permitio/pdp --version 0.0.6 \
  --namespace pdp \
  --values values.yaml \
  --set pdp.existingApiKeySecret.name=permitio-pdp-api-key \
  --set pdp.existingApiKeySecret.key=PDP_API_KEY \
  --wait
```

### Connect to another Permit API

The PDP fetches its policy from `https://api.permit.io`. To use another Permit API, such as a
self-hosted one, add it to `helm install` as the `PDP_CONTROL_PLANE` environment variable:

```bash
  --set 'pdp.pdpEnvs[0].name=PDP_CONTROL_PLANE' \
  --set 'pdp.pdpEnvs[0].value=https://permit.example.internal'
```

## Check it

```bash
kubectl port-forward -n pdp svc/permitio-pdp 7766:7766
curl http://localhost:7766/health
```

A healthy PDP answers HTTP `200` with `"status": "ok"`. Inside the cluster the PDP is at
`http://permitio-pdp.pdp.svc.cluster.local:7766`.

## Remove it

```bash
helm uninstall pdp -n pdp
kubectl delete namespace pdp
```
