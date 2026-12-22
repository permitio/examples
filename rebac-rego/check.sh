#!/usr/bin/env bash
set -euo pipefail

# Asks the OPA server from docker-compose.yml whether a user may take an action on a resource, and
# prints the decision and the role assignments that allow it.

if [ "$#" -ne 3 ]; then
	echo "usage: $0 <user> <action> <resource>" >&2
	echo "example: $0 sally edit file:gateway-config.yaml" >&2
	exit 2
fi

opa_url="${OPA_URL:-http://127.0.0.1:${OPA_PORT:-8181}}"
body="$(jq --null-input --arg user "$1" --arg action "$2" --arg resource "$3" \
	'{input: {user: $user, action: $action, resource: $resource}}')"

response="$(curl --fail --silent --show-error --max-time 10 \
	--retry 15 --retry-connrefused --retry-delay 1 \
	--header 'Content-Type: application/json' --data "$body" \
	"$opa_url/v1/data/app/rebac")" || {
		echo "OPA at $opa_url did not answer. Start it with: docker compose up -d" >&2
		exit 1
	}

jq --raw-output '
	.result
	| if .allow == null then error("OPA has no app.rebac policy loaded") else . end
	| "allow: \(.allow)",
	  (.allowing_assignments // [] | .[] | "  via \(.role) on \(.resource)")
' <<<"$response"
