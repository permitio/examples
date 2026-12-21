#!/usr/bin/env bash
# Starts a PDP for one Permit environment, runs the identity harness against it, and removes the
# PDP again. The env file sets PERMIT_API_KEY, and optionally PERMIT_API_URL (the backend as the
# container reaches it) and PDP_PORT. HARNESS_API_URL is the backend as this machine reaches it.
set -euo pipefail
[ $# -ge 1 ] || {
	echo "usage: $0 <env-file> [pytest arguments]" >&2
	exit 2
}
env_file=$(realpath "$1")
shift
here=$(cd "$(dirname "$0")" && pwd)

set -a
# shellcheck source=/dev/null
. "$env_file"
set +a
export HARNESS_API_URL=${HARNESS_API_URL:-http://localhost:8000}
export HARNESS_PDP_URL=http://localhost:${PDP_PORT:-7941}

compose() { docker compose -f "$here/compose.yml" "$@"; }
trap 'compose down' EXIT
compose up --detach --wait

cd "$here/../.."
uv run --frozen pytest harness/identity "$@"
