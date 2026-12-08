#!/bin/bash
# A stand-in for Claude Code in stream-json mode: it reports the claims server connected, takes one
# line, starts a refund exception the gateway would hold for a supervisor, and then waits.
# FAKE_MODE=orphan also starts a process that holds the output open and outlives this one; its pid
# goes to $FAKE_PIDFILE so the test can stop it.
echo '{"type":"system","subtype":"init","mcp_servers":[{"name":"claims","status":"connected"}]}'
read -r _
echo '{"type":"assistant","message":{"content":[{"type":"tool_use","id":"toolu_held","name":"mcp__claims__request_refund_exception","input":{"claim_id":"C-1311","amount_usd":900,"reason":"r"}}]}}'
if [ "$FAKE_MODE" = "orphan" ]; then
	sleep 120 &
	echo $! >"$FAKE_PIDFILE"
fi
exec sleep 120
