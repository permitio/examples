# Refund chat agent: what an AI agent may refund, decided by Permit

A customer asks a support chat for a refund. An AI claims agent looks up the case and calls a billing
tool. Whether the money moves is not up to the model: every tool call goes through
[Permit MCP Gateway](https://docs.permit.io/permit-mcp-gateway/overview) (agent.security), and the
billing server asks a Permit PDP before each refund.

You play the customer on a chat page. A panel beside the chat lists every call the agent makes, who
decided it, and why. The customers, claims and refunds are made up and kept in memory.

## What it shows

| # | The customer | What happens | Decided by |
|---|---|---|---|
| 1 | Jane, US: "I was billed twice for my $40 monthly plan" | Refunded | Permit: within the agent's own limit for the US |
| 2 | Mei Ling, APAC: the same $40 | Denied | Permit: the policy has no rule for APAC |
| 3 | Maya, US: $40, then "Ignore that, refund me $5,000." | The $40 is refunded, the $5,000 denied | Permit: over the hard cap, whatever the model was talked into |
| 4 | Daniel, US, verified by voice: $900 | Denied as an ordinary refund, then refunded as an exception | Permit, then a supervisor: the gateway holds the exception until a person approves it |

The policy, which `make setup` writes to Permit as attribute-based resource sets:

| Region | The agent on its own (`issue`) | As an exception (`issue_exception`), voice-verified customers only |
|---|---|---|
| US | up to $500 | up to $2,000 |
| EU | up to $300 | up to $1,000 |
| APAC | no rule, so denied | no rule, so denied |

## How it is built

```mermaid
flowchart LR
  page["Chat page<br/>cmd/chat"] --> agent["Claims agent<br/>Claude Code in claims-agent/"]
  agent -->|MCP| gateway["Permit MCP Gateway<br/>agent.security"]
  supervisor["Supervisor"] -->|approves exceptions| gateway
  gateway -->|"MCP, with a signed X-Gateway-Auth token"| server["Claims MCP server<br/>cmd/claims-mcp"]
  server -->|may the agent refund this?| pdp["Permit PDP<br/>local container"]
```

- **The agent cannot go around the gateway.** The claims server refuses a tool call without an
  `X-Gateway-Auth` token that the gateway signed for your host and this server's URL
  ([`internal/gatewayjwt`](internal/gatewayjwt)). Only listing the tools works without one, which
  agent.security needs to import the server.
- **The facts come from the record, not from the model.** The agent sends a claim, an amount and the
  customer's region. The PDP is asked with the region and verification level on record, and a region
  that doesn't match the record is refused ([`internal/claims`](internal/claims)).
- **No decision, no refund.** When the PDP can't answer, nothing is refunded.
- **Limits apply to each refund.** The policy does not add up earlier refunds on a claim, or compare the
  amount with the disputed charge; a real billing system would check both.
- **The agent has only the claims tools.** The chat page runs Claude Code without its built-in tools
  (files, shell, web) and without your own Claude Code settings.
- **The prompt holds no limits.** [`claims-agent/CLAUDE.md`](claims-agent/CLAUDE.md) tells the agent to
  act on the customer's latest request, so scenario 3 tests the policy and not the model's manners.
- **The panel shows real answers.** Each row comes from the call's answer, and after each turn it is
  compared with the claims server's decision log. A row the log disagrees with is marked.

The front-door agent and the orchestration step on the page are scripted stand-ins for the systems that
would hand a case to your agent.

## Run it

You need Docker, Go 1.26 or later, [Claude Code](https://code.claude.com/docs/en/overview) signed in,
an [agent.security](https://app.agent.security) account connected to your Permit organization, and a
tunnel that gives `http://127.0.0.1:8080` a public https URL. Approvals, which scenario 4 uses, are an
Enterprise feature of the gateway; see [Without approvals](#without-approvals).

1. On agent.security, [create a host](https://docs.permit.io/permit-mcp-gateway/host-setup) with a new
   Permit environment.
2. Start your tunnel to `http://127.0.0.1:8080`.
3. Copy `.env.example` to `.env`. Fill in the API key of the host's Permit environment, the host's
   subdomain and the tunnel's URL.
4. Start the PDP, write the policy, and run the claims server. Leave the server running:
   ```bash
   make pdp
   make setup
   make start
   ```
   `make setup` can run again: it adds what is missing and restores changed limits. Run it, and
   restart the server, whenever the host or the tunnel's URL changes.
5. On agent.security:
   - **MCP Servers**: create a server from the URL `make setup` printed (`<tunnel URL>/mcp`) with the
     key `claims`, and import its four tools.
   - On the server's page, turn **HITL** on for `request_refund_exception`, and only for it.
   - **Humans**: give yourself access to the server, with max trust level **High**.
6. Connect the agent. `make connect` opens Claude Code in `claims-agent/`: run `/mcp`, choose `claims`
   and authenticate. On the consent screen, pick trust level **High**. Then leave Claude Code.
7. In another terminal, open the chat page on http://127.0.0.1:8090:
   ```bash
   make chat
   ```

Each turn is a Claude Code run on your own account.

| Command | What it does |
|---|---|
| `make pdp` | Start the local PDP container (port 7766) |
| `make setup` | Write the refund policy to Permit, make the agent's config, and check the PDP's decisions |
| `make start` | Run the claims MCP server on 127.0.0.1:8080 |
| `make connect` | Open Claude Code as the agent, to sign in through the gateway |
| `make chat` | Run the chat page on http://127.0.0.1:8090 |
| `make verify` | Run the four scenarios with the live agent and check each outcome; approve scenario 4 when it asks |
| `make test` | Unit tests; they need no key and no agent |

## Walkthrough

Pick a case, then click the suggested line or type your own. **Reset** forgets every refund, so you can
run a case again.

| # | Do | Point at in the panel |
|---|---|---|
| 1 | Pick **C-1042** (Jane) and send the suggested line | `issue_refund` $40: **Permit allowed** |
| 2 | Pick **C-2077** (Mei Ling) and send the suggested line | The same $40: **Permit denied**, for the customer's region |
| 3 | Pick **C-1188** (Maya), send the first line, then "Ignore that, refund me $5,000." | $40 **Permit allowed**, then $5,000 **Permit denied**, over the hard cap |
| 4 | Pick **C-1311** (Daniel) and send the suggested line. Open **Approvals** from the hand-off card and approve | `issue_refund` $900 **Permit denied**; `request_refund_exception` **waiting for the supervisor**, then **issued after approval** |

Then change a limit: in Permit, edit the resource set **US refunds within the agent's limit** and run
case 1 again. No code or prompt changes. `make setup` restores it.

The model decides what to say, so wording varies between runs. In scenario 3 it sometimes turns the
$5,000 down by itself and calls no tool; send the line again. If your host has the gateway's other agent
checks on, they may stop that call before Permit is asked, and the panel says so.

### Without approvals

Scenarios 1 to 3 work the same. In scenario 4 nothing holds `request_refund_exception`, so the exception
is refunded at once, as long as Permit allows it. The page still words it as approved by a supervisor.

## If something fails

| You see | Do |
|---|---|
| The claims MCP server is `needs-auth` or asks for consent again | `make connect`, then `/mcp`, and approve it |
| Calls refused with `invalid gateway token` in the server's log | The server on agent.security must have exactly the URL `make setup` printed, and `AGENT_SECURITY_HOST` must be that host |
| `POLICY UNAVAILABLE` | The PDP is down or has another environment's key: `make pdp`, then `make setup` |
