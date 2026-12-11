# Run the PDP with Docker Compose

[`docker-compose.yml`](docker-compose.yml) runs one PDP, `permitio/pdp-v2:0.9.16`, on
`127.0.0.1:7766`, with a health check and a restart policy. Use it on a single host, or to try the PDP
next to an application you run locally.

## Run it

```bash
git clone https://github.com/permitio/examples
cd examples/pdp-deployments/docker-compose
cp .env.example .env   # then set PERMIT_API_KEY in .env
docker compose up -d --wait
```

`--wait` returns once the PDP is healthy: it has fetched its policy from Permit and answers checks.

| Variable         | Default                 | What it sets                                         |
| ---------------- | ----------------------- | ---------------------------------------------------- |
| `PERMIT_API_KEY` | none, required          | The environment API key, passed to the PDP as `PDP_API_KEY` |
| `PERMIT_API_URL` | `https://api.permit.io` | The control plane, passed as `PDP_CONTROL_PLANE`     |
| `PDP_PORT`       | `7766`                  | The host port, on `127.0.0.1`                        |

## Check it

```bash
curl http://localhost:7766/health
```

A healthy PDP answers HTTP `200` with `"status": "ok"`. Point your SDK's PDP URL at
`http://localhost:7766`, or at `http://pdp:7000` from another service in the same Compose project.
The port is published on the loopback address only, because anyone who can reach the PDP can send
it permission checks. To serve other hosts, change `127.0.0.1` in `ports` and restrict access with a
firewall.

A permission check straight against the PDP, with your API key:

```bash
curl http://localhost:7766/allowed \
  -H "Authorization: Bearer $PERMIT_API_KEY" -H 'Content-Type: application/json' \
  -d '{"user": {"key": "jane"}, "action": "read", "resource": {"type": "document", "tenant": "default"}}'
```

It answers `{"allow": false, ...}` until the environment has a policy that lets `jane` read
documents.

## Stop it

```bash
docker compose down
```
