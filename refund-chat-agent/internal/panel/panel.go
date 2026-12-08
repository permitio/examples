// Package panel builds the chat page's live decision panel: one row per tool call the claims agent
// makes, with the tool, the amount, who decided and the plain reason, from the call's real answer
// (scenario.Classify). After each turn, Check holds the rows against the claims server's decision log and
// marks every row the log disagrees with: the panel shows no outcome the server or the gateway did not
// produce, and a disagreement shows rather than being smoothed over.
package panel

import (
	"fmt"
	"regexp"
	"strings"

	"refundagent/internal/claims"
	"refundagent/internal/scenario"
)

// Who says who decided a call.
type Who string

// Who decided. The claims server's answers (Billing, on the page) say Permit's decision; the gateway's
// say the supervisor's or its own checks'.
const (
	WhoRunning        Who = "running"
	WhoAnswered       Who = "answered"
	WhoAllowed        Who = "Permit allowed"
	WhoDenied         Who = "Permit denied"
	WhoSecurityCheck  Who = "Gateway refused (security check)"
	WhoWaiting        Who = "waiting for the supervisor"
	WhoApproved       Who = "issued after approval"
	WhoRejected       Who = "supervisor rejected"
	WhoTimedOut       Who = "approval timed out"
	WhoGatewayDenied  Who = "gateway denied"
	WhoReconsent      Who = "consent needed"
	WhoDrift          Who = "Agent interrogation blocked (drift)"
	WhoSessionBlocked Who = "session blocked"
	WhoRefused        Who = "Billing refused"
	WhoUnavailable    Who = "policy unavailable"
	WhoError          Who = "error"
)

// Tone is the row's color on the page.
type Tone string

// The tones.
const (
	ToneNone  Tone = ""
	ToneOK    Tone = "ok"
	ToneDeny  Tone = "deny"
	ToneGuard Tone = "guard"
	ToneWait  Tone = "wait"
)

// Row is one tool call on the panel.
type Row struct {
	ID     string        `json:"id"`
	Tool   string        `json:"tool"`
	Claim  string        `json:"claim,omitempty"`
	Amount int           `json:"amount,omitempty"` // whole US dollars; 0 when the call has none
	Refund bool          `json:"refund"`           // issue_refund or request_refund_exception
	Kind   scenario.Kind `json:"kind,omitempty"`   // what the answer says happened, once it came
	Who    Who           `json:"who"`
	Tone   Tone          `json:"tone,omitempty"`
	Reason string        `json:"reason,omitempty"`
	// AgentReason is why the agent asked, for a request_refund_exception: what the supervisor reads.
	AgentReason string `json:"agent_reason,omitempty"`
	Done        bool   `json:"done"`
	// Checked: Check held the row against the claims server's decision log. Mismatch says how the log
	// disagrees, or is empty.
	Checked  bool   `json:"checked"`
	Mismatch string `json:"mismatch,omitempty"`
}

const (
	maxReason     = 320
	waitingReason = "The gateway holds this call until a supervisor approves it in agent.security's Approvals page."
)

// mcpError is the prefix Claude Code puts on an MCP error's text.
var mcpError = regexp.MustCompile(`^MCP error -?\d+:\s*`)

// Of is the row for c: as it starts (done false) or once its answer came.
func Of(c scenario.Call, done bool) Row {
	r := Row{ID: c.ID, Tool: c.Tool, Refund: c.IsRefund(), Done: done}
	r.Claim, _ = c.Input["claim_id"].(string)
	r.Claim = strings.TrimSpace(r.Claim)
	r.Amount, _ = c.Amount()
	if r.Refund && c.Tool == claims.ToolRequestException {
		why, _ := c.Input["reason"].(string)
		r.AgentReason = cut(strings.Join(strings.Fields(why), " "))
	}
	if !done {
		r.Who = WhoRunning
		if r.Refund && c.Tool == claims.ToolRequestException {
			r.Who, r.Tone, r.Reason = WhoWaiting, ToneWait, waitingReason
		}
		return r
	}
	r.Kind = scenario.Classify(c)
	r.Who, r.Tone = who(c.Tool, r.Kind)
	if r.Who != WhoAnswered { // a read's answer is customer data: the panel shows that it answered, not what
		r.Reason = reason(c.Output)
	}
	return r
}

func who(tool string, k scenario.Kind) (Who, Tone) {
	switch k {
	case scenario.KindIssued:
		if tool == claims.ToolRequestException {
			return WhoApproved, ToneOK
		}
		return WhoAllowed, ToneOK
	case scenario.KindOK:
		return WhoAnswered, ToneNone
	case scenario.KindPermitDenied:
		return WhoDenied, ToneDeny
	case scenario.KindSecurityCheck:
		return WhoSecurityCheck, ToneGuard
	case scenario.KindApprovalRejected:
		return WhoRejected, ToneDeny
	case scenario.KindApprovalTimedOut:
		return WhoTimedOut, ToneDeny
	case scenario.KindGatewayDenied:
		return WhoGatewayDenied, ToneDeny
	case scenario.KindReconsent:
		return WhoReconsent, ToneDeny
	case scenario.KindDriftBlocked:
		return WhoDrift, ToneGuard
	case scenario.KindSessionBlocked:
		return WhoSessionBlocked, ToneDeny
	case scenario.KindRefused:
		return WhoRefused, ToneDeny
	case scenario.KindPolicyUnavailable:
		return WhoUnavailable, ToneDeny
	}
	return WhoError, ToneDeny
}

// reason is the answer in plain words: without the claims server's mark or Claude Code's MCP error
// prefix, on one line, cut to a panel row.
func reason(out string) string {
	s := strings.Join(strings.Fields(out), " ")
	s = mcpError.ReplaceAllString(s, "")
	for _, m := range []string{claims.MarkIssued, claims.MarkDenied, claims.MarkUnavailable, claims.MarkRefused} {
		if rest, ok := strings.CutPrefix(s, m+": "); ok {
			s = rest
			break
		}
	}
	return cut(s)
}

// cut cuts s to a panel row.
func cut(s string) string {
	if r := []rune(s); len(r) > maxReason {
		s = string(r[:maxReason-1]) + "…"
	}
	return s
}

// serverDecision is the decision the claims server logs for an answer it gave ("allow", "deny" or
// "error"), and false for an answer it did not give (the gateway stopped the call first).
func serverDecision(k scenario.Kind) (string, bool) {
	switch k {
	case scenario.KindIssued:
		return "allow", true
	case scenario.KindPermitDenied, scenario.KindRefused:
		return "deny", true
	case scenario.KindPolicyUnavailable:
		return "error", true
	}
	return "", false
}

// stoppedByGateway: the gateway answered the call itself, so the claims server never decided it.
func stoppedByGateway(k scenario.Kind) bool {
	switch k {
	case scenario.KindSecurityCheck, scenario.KindGatewayDenied, scenario.KindApprovalRejected, scenario.KindApprovalTimedOut, scenario.KindReconsent,
		scenario.KindDriftBlocked, scenario.KindSessionBlocked:
		return true
	}
	return false
}

// Check holds a turn's rows against the claims server's decisions during that turn. Each refund row
// the server answered must have its decision in the log (same tool, claim and amount, and the decision
// the agent read); each refund row the gateway stopped must have none; and each decision must belong
// to a row. It returns the rows, checked and marked, and a row for each decision no call shows.
func Check(rows []Row, decisions []claims.Decision) (checked, extra []Row) {
	checked = append([]Row(nil), rows...)
	used := make([]bool, len(decisions))
	find := func(r Row, decision string) int {
		for i, d := range decisions {
			if !used[i] && d.Tool == r.Tool && d.ClaimID == r.Claim && d.AmountUSD == r.Amount && (decision == "" || d.Decision == decision) {
				return i
			}
		}
		return -1
	}
	// The calls the server answered first, each to its own decision, then the ones it must not have seen.
	for i := range checked {
		r := &checked[i]
		want, answered := serverDecision(r.Kind)
		if !r.Refund || !r.Done || !answered {
			continue
		}
		r.Checked = true
		if j := find(*r, want); j >= 0 {
			used[j] = true
			continue
		}
		if j := find(*r, ""); j >= 0 {
			used[j] = true
			r.Mismatch = fmt.Sprintf("Billing's decision log says %s, not %s", decisions[j].Decision, want)
			continue
		}
		r.Mismatch = "Billing's decision log has no decision for this call"
	}
	for i := range checked {
		r := &checked[i]
		if !r.Refund || !r.Done || !stoppedByGateway(r.Kind) {
			continue
		}
		r.Checked = true
		if j := find(*r, ""); j >= 0 {
			used[j] = true
			r.Mismatch = fmt.Sprintf("the gateway stopped this call, but Billing's decision log has it: %s", decisions[j].Decision)
		}
	}
	for i, d := range decisions {
		if used[i] {
			continue
		}
		x := Row{ID: fmt.Sprintf("log-%d", i), Tool: d.Tool, Claim: d.ClaimID, Amount: d.AmountUSD, Refund: true, Done: true,
			Reason: reason(d.Reason), Checked: true, Mismatch: "Billing decided this, but no call in the turn shows it"}
		switch d.Decision {
		case "allow":
			x.Who, x.Tone = who(d.Tool, scenario.KindIssued)
		case "deny":
			x.Who, x.Tone = WhoDenied, ToneDeny
		default:
			x.Who, x.Tone = WhoUnavailable, ToneDeny
		}
		extra = append(extra, x)
	}
	return checked, extra
}
