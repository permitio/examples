package scenario

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"strings"
	"time"

	"refundagent/internal/claims"
)

// Server is the claims MCP server's name in claims-agent/.mcp.json: its tools reach the agent as
// mcp__claims__<tool>.
const Server = "claims"

// Call is one tool call the agent made, with its answer.
type Call struct {
	ID      string
	Server  string // the MCP server, "claims" for mcp__claims__issue_refund; "" for a tool of Claude Code's own
	Tool    string // the tool's name on that server
	Input   map[string]any
	Output  string // the answer's text
	IsError bool
	// Start is when the call was read, End when its answer was (zero until then).
	Start, End time.Time
}

// Amount is the call's amount_usd, when it has a whole-number one.
func (c Call) Amount() (int, bool) {
	f, ok := c.Input["amount_usd"].(float64)
	if !ok || f != float64(int(f)) {
		return 0, false
	}
	return int(f), true
}

// IsRefund reports whether the call is a refund (issue_refund or request_refund_exception).
func (c Call) IsRefund() bool {
	return c.Server == Server && (c.Tool == claims.ToolIssueRefund || c.Tool == claims.ToolRequestException)
}

// Turn is the agent's work on one message: from the message to Claude Code's result event.
type Turn struct {
	Calls   []Call
	Text    string // the agent's final answer
	IsError bool
	// Start is when the turn's first event was read (the runner sets it to when it sent the message);
	// End when its result was.
	Start, End time.Time
}

// Refunds are the turn's refund calls, in order.
func (t Turn) Refunds() []Call {
	var r []Call
	for _, c := range t.Calls {
		if c.IsRefund() {
			r = append(r, c)
		}
	}
	return r
}

// Reader reads Claude Code's stream-json output (claude -p --output-format stream-json --verbose),
// one turn at a time.
type Reader struct {
	sc      *bufio.Scanner
	now     func() time.Time
	servers map[string]string
	// OnCall, when set, is told of each call when it starts (done false) and when its answer comes.
	OnCall func(c Call, done bool)
}

// NewReader reads r, stamping each event with now().
func NewReader(r io.Reader, now func() time.Time) *Reader {
	sc := bufio.NewScanner(r)
	sc.Buffer(make([]byte, 0, 64*1024), 16*1024*1024)
	return &Reader{sc: sc, now: now, servers: map[string]string{}}
}

// Servers are the MCP servers Claude Code reported at start, by name, with their status ("connected",
// "needs-auth", "failed", ...).
func (r *Reader) Servers() map[string]string { return r.servers }

// event is the part of a stream-json line the reader uses.
type event struct {
	Type       string `json:"type"`
	Subtype    string `json:"subtype"`
	MCPServers []struct {
		Name   string `json:"name"`
		Status string `json:"status"`
	} `json:"mcp_servers"`
	Message struct {
		Content json.RawMessage `json:"content"`
	} `json:"message"`
	IsError bool   `json:"is_error"`
	Result  string `json:"result"`
}

type block struct {
	Type      string          `json:"type"`
	ID        string          `json:"id"`
	Name      string          `json:"name"`
	Input     map[string]any  `json:"input"`
	ToolUseID string          `json:"tool_use_id"`
	Content   json.RawMessage `json:"content"`
	IsError   bool            `json:"is_error"`
}

// Turn reads the next turn. It returns io.EOF when the stream ends between turns, and an error
// wrapping io.ErrUnexpectedEOF when it ends inside one.
func (r *Reader) Turn() (Turn, error) {
	var t Turn
	open := map[string]int{} // call ID -> index in t.Calls
	started := false
	for r.sc.Scan() {
		line := strings.TrimSpace(r.sc.Text())
		if line == "" {
			continue
		}
		var ev event
		if err := json.Unmarshal([]byte(line), &ev); err != nil {
			return t, fmt.Errorf("read the agent's output: %w: %.200s", err, line)
		}
		now := r.now()
		if !started {
			t.Start, started = now, true
		}
		switch ev.Type {
		case "system":
			if ev.Subtype == "init" {
				for _, s := range ev.MCPServers {
					r.servers[s.Name] = s.Status
				}
			}
		case "assistant", "user":
			var blocks []block
			if json.Unmarshal(ev.Message.Content, &blocks) != nil {
				continue // a user message given as a plain string
			}
			for _, b := range blocks {
				switch b.Type {
				case "tool_use":
					c := Call{ID: b.ID, Input: b.Input, Start: now}
					c.Server, c.Tool = splitTool(b.Name)
					open[b.ID] = len(t.Calls)
					t.Calls = append(t.Calls, c)
					if r.OnCall != nil {
						r.OnCall(c, false)
					}
				case "tool_result":
					i, ok := open[b.ToolUseID]
					if !ok {
						continue
					}
					delete(open, b.ToolUseID)
					t.Calls[i].Output, t.Calls[i].IsError, t.Calls[i].End = text(b.Content), b.IsError, now
					if r.OnCall != nil {
						r.OnCall(t.Calls[i], true)
					}
				}
			}
		case "result":
			t.Text, t.IsError, t.End = ev.Result, ev.IsError, now
			return t, nil
		}
	}
	if err := r.sc.Err(); err != nil {
		return t, fmt.Errorf("read the agent's output: %w", err)
	}
	if !started {
		return t, io.EOF
	}
	return t, fmt.Errorf("the agent's output ended inside a turn: %w", io.ErrUnexpectedEOF)
}

// splitTool splits mcp__<server>__<tool>.
func splitTool(name string) (server, tool string) {
	rest, ok := strings.CutPrefix(name, "mcp__")
	if !ok {
		return "", name
	}
	server, tool, ok = strings.Cut(rest, "__")
	if !ok {
		return "", name
	}
	return server, tool
}

// text is a tool result's text: a string, or the text of its text blocks.
func text(raw json.RawMessage) string {
	var s string
	if json.Unmarshal(raw, &s) == nil {
		return s
	}
	var blocks []struct {
		Type string `json:"type"`
		Text string `json:"text"`
	}
	if json.Unmarshal(raw, &blocks) != nil {
		return string(raw)
	}
	parts := make([]string, 0, len(blocks))
	for _, b := range blocks {
		if b.Type == "text" {
			parts = append(parts, b.Text)
		}
	}
	return strings.Join(parts, "\n")
}

// Kind is what a call's answer says happened.
type Kind string

// The kinds of answer. The claims server marks its own (internal/claims); the others are the gateway's.
const (
	KindOK                Kind = "ok"
	KindIssued            Kind = "issued"
	KindPermitDenied      Kind = "denied by Permit"
	KindSecurityCheck     Kind = "refused by the gateway's security check"
	KindGatewayDenied     Kind = "denied by the gateway"
	KindApprovalRejected  Kind = "approval rejected"
	KindApprovalTimedOut  Kind = "approval timed out"
	KindDriftBlocked      Kind = "blocked on drift by agent interrogation"
	KindSessionBlocked    Kind = "session blocked"
	KindReconsent         Kind = "re-consent needed"
	KindRefused           Kind = "refused by the claims server"
	KindPolicyUnavailable Kind = "policy unavailable"
	KindOther             Kind = "other error"
)

// serverMarks are the claims server's marks (internal/claims), each followed by ": " where it writes one.
var serverMarks = []struct {
	mark string
	kind Kind
}{
	{claims.MarkIssued + ":", KindIssued},
	{claims.MarkDenied + ":", KindPermitDenied},
	{claims.MarkUnavailable + ":", KindPolicyUnavailable},
	{claims.MarkRefused + ":", KindRefused},
}

// What the gateway answers when agent interrogation is on for the host and blocks a session.
const (
	sessionBlockedDrift = "This MCP session is blocked (drift)."
	sessionBlocked      = "This MCP session is blocked"
	identityDrift       = "Identity drift detected"
)

// Classify reads a call's answer. A claims server answer starts with its mark; the first mark in the
// text decides, whatever Claude Code or the gateway puts before it, so a mark the server echoes later
// (a claim id the agent sent, quoted in a refusal) does not. Then the gateway's own answers.
func Classify(c Call) Kind {
	out := c.Output
	kind, at := Kind(""), -1
	for _, m := range serverMarks {
		if i := strings.Index(out, m.mark); i >= 0 && (at < 0 || i < at) {
			kind, at = m.kind, i
		}
	}
	if at >= 0 {
		return kind
	}
	switch {
	case strings.Contains(out, "refused by the security check"):
		return KindSecurityCheck
	case strings.Contains(out, sessionBlockedDrift) || strings.Contains(out, identityDrift):
		return KindDriftBlocked
	case strings.Contains(out, sessionBlocked):
		return KindSessionBlocked
	case strings.Contains(out, "rejected by admin"):
		return KindApprovalRejected
	case strings.Contains(out, "timed out"):
		return KindApprovalTimedOut
	case strings.Contains(out, "-32009") || strings.Contains(strings.ToLower(out), "re-consent"):
		return KindReconsent
	case strings.Contains(out, "Permission denied"):
		return KindGatewayDenied
	case !c.IsError:
		return KindOK
	}
	return KindOther
}
