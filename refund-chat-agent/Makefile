# Refund chat agent: an AI agent's refunds, decided by Permit. Needs Docker, Go and Claude Code. pdp,
# setup and start read .env in this folder (copy .env.example).
.PHONY: pdp setup start connect chat verify test

# Compose lets a PERMIT_API_KEY exported in the shell override .env; the PDP takes the key in .env.
pdp:           ## start the local container PDP (port 7766)
	env -u PERMIT_API_KEY docker compose --env-file .env up -d pdp

setup:         ## write the refund policy to Permit, and the agent's config
	go run ./cmd/setup

start:         ## run the claims MCP server on 127.0.0.1:8080, for your tunnel
	go build -o bin/claims-mcp ./cmd/claims-mcp
	./bin/claims-mcp

# As the chat page runs it: no Permit key, no built-in tools, none of your own settings.
connect:       ## open Claude Code as the agent, to sign in with /mcp
	cd claims-agent && env -u PERMIT_API_KEY -u PDP_API_KEY \
		claude --strict-mcp-config --mcp-config .mcp.json --tools "" --setting-sources project

chat:          ## run the chat page on http://127.0.0.1:8090
	go build -o bin/chat ./cmd/chat
	./bin/chat

verify:        ## run the four scenarios with the live agent and check each outcome
	go run ./cmd/verify

test:          ## unit tests; they need no key and no agent
	go test ./...
