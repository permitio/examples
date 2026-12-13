#!/usr/bin/env bash
# End-to-end check against the running Compose stack: the requests the blog post makes, against
# the Cedar agent and both blog APIs. Then it adds the post's karma rule to policy/writer.cedar,
# waits for OPAL to deliver it to the agent, checks the decisions change, and restores the file.
#
# Usage: docker compose up -d --build --wait && scripts/e2e.sh
set -euo pipefail

cd "$(dirname "$0")/.."

AGENT_URL="${AGENT_URL:-http://127.0.0.1:${CEDAR_AGENT_PORT:-8180}}"
NODE_URL="${NODE_URL:-http://127.0.0.1:${NODE_APP_PORT:-3000}}"
PYTHON_URL="${PYTHON_URL:-http://127.0.0.1:${PYTHON_APP_PORT:-3001}}"
POLICY=policy/writer.cedar
# How long OPAL may take to deliver a policy commit: the watch loop (3 s), the server's polling
# interval (10 s) and the client update, with room to spare on a slow runner.
DEADLINE_SECONDS=90

failures=0

# decision USER ACTION CONTEXT: the Cedar agent's answer for the article resource.
decision() {
	local body
	body="$(printf '{"principal":"User::\\"%s\\"","action":"Action::\\"%s\\"",' "$1" "$2")"
	body+="$(printf '"resource":"ResourceType::\\"article\\"","context":%s}' "$3")"
	curl --silent --show-error --fail --max-time 5 -X POST "$AGENT_URL/v1/is_authorized" \
		-H 'Content-Type: application/json' -d "$body" |
		python3 -c 'import json, sys; print(json.load(sys.stdin)["decision"])'
}

# status BASE_URL METHOD PATH USER [BODY]: the HTTP status a blog API answers.
status() {
	local args=(--silent --output /dev/null --write-out '%{http_code}' --max-time 10
		-X "$2" "$1$3" -H "user: $4")
	if [[ $# -ge 5 ]]; then
		args+=(-H 'Content-Type: application/json' -d "$5")
	fi
	curl "${args[@]}"
}

expect() {
	local what="$1" want="$2" got="$3"
	if [[ "$got" == "$want" ]]; then
		echo "ok   $what: $got"
	else
		echo "FAIL $what: want $want, got $got"
		failures=$((failures + 1))
	fi
}

echo "== RBAC: the policy as committed"
expect 'agent: writer delete' Deny "$(decision writer@blog.app delete '{}')"
expect 'agent: writer post' Allow "$(decision writer@blog.app post '{}')"
for app in "$NODE_URL" "$PYTHON_URL"; do
	expect "$app GET /article as user" 200 "$(status "$app" GET /article user@blog.app)"
	expect "$app POST /article/2 as writer" 200 "$(status "$app" POST /article/2 writer@blog.app)"
	expect "$app POST /article/2 as user" 403 "$(status "$app" POST /article/2 user@blog.app)"
	expect "$app DELETE /article/2 as writer" 403 "$(status "$app" DELETE /article/2 writer@blog.app)"
	expect "$app DELETE /article/2 as admin" 200 "$(status "$app" DELETE /article/2 admin@blog.app)"
	expect "$app POST published as writer" 200 \
		"$(status "$app" POST /article/2 writer@blog.app '{"published": true}')"
	expect "$app GET /article without a user" 401 "$(status "$app" GET /article '')"
done

echo "== ABAC: add the karma rule to $POLICY and wait for OPAL"
original="$(mktemp)"
cp "$POLICY" "$original"
restore() {
	cp "$original" "$POLICY"
	rm -f "$original"
}
trap restore EXIT

cat >"$POLICY" <<'CEDAR'
// Writers can post and put articles: published ones only with more than 1000 karma
permit(
    principal in Role::"writer",
    action in [Action::"post", Action::"put"],
    resource in ResourceType::"article"
) when { principal.karma > 1000 || (context has published && context.published == false) };
CEDAR

start=$SECONDS
until [[ "$(decision writer@blog.app post '{"published":true}')" == Deny ]]; do
	if ((SECONDS - start > DEADLINE_SECONDS)); then
		echo "FAIL the policy change did not reach the Cedar agent within ${DEADLINE_SECONDS}s"
		exit 1
	fi
	sleep 2
done
echo "ok   OPAL delivered the new policy in $((SECONDS - start))s"

for app in "$NODE_URL" "$PYTHON_URL"; do
	expect "$app POST published as senior_writer" 200 \
		"$(status "$app" POST /article/2 senior_writer@blog.app '{"published": true}')"
	expect "$app POST published as writer" 403 \
		"$(status "$app" POST /article/2 writer@blog.app '{"published": true}')"
	expect "$app POST unpublished as writer" 200 \
		"$(status "$app" POST /article/2 writer@blog.app '{"published": false}')"
done

echo "== Restore $POLICY and wait for OPAL"
restore
trap - EXIT
start=$SECONDS
until [[ "$(decision writer@blog.app post '{"published":true}')" == Allow ]]; do
	if ((SECONDS - start > DEADLINE_SECONDS)); then
		echo "FAIL the restored policy did not reach the Cedar agent within ${DEADLINE_SECONDS}s"
		exit 1
	fi
	sleep 2
done
echo "ok   OPAL delivered the restored policy in $((SECONDS - start))s"

if ((failures > 0)); then
	echo "$failures check(s) failed"
	exit 1
fi
echo "All checks passed"
