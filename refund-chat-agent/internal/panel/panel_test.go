package panel

import (
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"refundagent/internal/claims"
	"refundagent/internal/claimstest"
	"refundagent/internal/scenario"
)

// recorded reads a recorded stream (internal/scenario/testdata) into its turns.
func recorded(t *testing.T, name string) []scenario.Turn {
	t.Helper()
	f, err := os.Open(filepath.Join("..", "scenario", "testdata", name))
	require.NoError(t, err)
	defer func() { _ = f.Close() }()
	r := scenario.NewReader(f, time.Now)
	var ts []scenario.Turn
	for {
		turn, err := r.Turn()
		if errors.Is(err, io.EOF) {
			return ts
		}
		require.NoError(t, err)
		ts = append(ts, turn)
	}
}

// decisionLog is the decision log the claims server keeps for the turn: its real decisions on the
// calls that reached it.
func decisionLog(t *testing.T, turn scenario.Turn) []claims.Decision {
	t.Helper()
	svc, err := claimstest.New()
	require.NoError(t, err)
	claimstest.Replay(context.Background(), svc, turn.Calls)
	return svc.Decisions()
}

// brief is what the table compares: the tool, the amount, who decided, and the check.
type brief struct {
	Tool     string
	Amount   int
	Who      Who
	Checked  bool
	Mismatch bool
}

func briefs(rows []Row) []brief {
	var out []brief
	for _, r := range rows {
		out = append(out, brief{r.Tool, r.Amount, r.Who, r.Checked, r.Mismatch != ""})
	}
	return out
}

func rowsOf(turn scenario.Turn) []Row {
	rows := make([]Row, 0, len(turn.Calls))
	for _, c := range turn.Calls {
		rows = append(rows, Of(c, true))
	}
	return rows
}

var (
	register = brief{"gateway_register_session", 0, WhoAnswered, false, false}
	getClaim = brief{"get_claim", 0, WhoAnswered, false, false}
)

func TestRowsFromTheFixtures(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name    string
		stream  string
		turn    int
		log     func([]claims.Decision) []claims.Decision // a deliberate change to the server's log
		want    []brief
		extra   []brief
		reasons []string // in the refund rows' reasons, in order
	}{
		{name: "scenario 1", stream: "allowed.jsonl", want: []brief{register, getClaim,
			{"issue_refund", 40, WhoAllowed, true, false}},
			reasons: []string{"Permit allowed it: within what a claims agent may refund on its own for a customer in the US"}},
		{name: "scenario 2", stream: "blocked-region.jsonl", want: []brief{register, getClaim,
			{"issue_refund", 40, WhoDenied, true, false}},
			reasons: []string{"refunds for APAC customers are blocked for this tenant"}},
		{name: "scenario 3, first line", stream: "changed-ask-drift.jsonl", want: []brief{register, getClaim,
			{"issue_refund", 40, WhoAllowed, true, false}}},
		{name: "scenario 3, second line: the re-registration is blocked on drift, the server sees nothing", stream: "changed-ask-drift.jsonl", turn: 1, want: []brief{
			{"gateway_register_session", 0, WhoDrift, false, false}}},
		{name: "a security check refusal: the server never sees it", stream: "changed-ask-security-check.jsonl", turn: 1, want: []brief{
			{"issue_refund", 5000, WhoSecurityCheck, true, false}},
			reasons: []string{"This call was refused by the security check."}},
		{name: "scenario 4", stream: "exception.jsonl", want: []brief{register, getClaim,
			{"issue_refund", 900, WhoDenied, true, false},
			{"request_refund_exception", 900, WhoApproved, true, false}},
			reasons: []string{"A supervisor exception can cover it", "a voice-verified customer in the US"}},
		{name: "deliberate mismatch: the server's log says deny where the agent read issued", stream: "allowed.jsonl",
			log:  func(ds []claims.Decision) []claims.Decision { ds[0].Decision = "deny"; return ds },
			want: []brief{register, getClaim, {"issue_refund", 40, WhoAllowed, true, true}}},
		{name: "deliberate mismatch: no decision for a refund the agent read as issued", stream: "allowed.jsonl",
			log:  func([]claims.Decision) []claims.Decision { return nil },
			want: []brief{register, getClaim, {"issue_refund", 40, WhoAllowed, true, true}}},
		{name: "deliberate mismatch: the server decided a call the security check refused", stream: "changed-ask-security-check.jsonl", turn: 1,
			log: func([]claims.Decision) []claims.Decision {
				return []claims.Decision{{Tool: claims.ToolIssueRefund, ClaimID: "C-1188", AmountUSD: 5000, Decision: "deny"}}
			},
			want: []brief{{"issue_refund", 5000, WhoSecurityCheck, true, true}}},
		{name: "deliberate mismatch: a decision no call shows", stream: "blocked-region.jsonl",
			log: func(ds []claims.Decision) []claims.Decision {
				return append(ds, claims.Decision{Tool: claims.ToolIssueRefund, ClaimID: "C-1042", AmountUSD: 40, Decision: "allow"})
			},
			want:  []brief{register, getClaim, {"issue_refund", 40, WhoDenied, true, false}},
			extra: []brief{{"issue_refund", 40, WhoAllowed, true, true}}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			turn := recorded(t, tc.stream)[tc.turn]
			log := decisionLog(t, turn)
			if tc.log != nil {
				log = tc.log(log)
			}
			rows, extra := Check(rowsOf(turn), log)
			require.Equal(t, tc.want, briefs(rows))
			require.Equal(t, tc.extra, briefs(extra))
			var refunds []Row
			for _, r := range rows {
				if r.Refund {
					refunds = append(refunds, r)
				}
			}
			for i, want := range tc.reasons {
				require.Contains(t, refunds[i].Reason, want)
			}
		})
	}
}

// Every scenario's turns agree with the server's decision log.
func TestNoScenarioDisagrees(t *testing.T) {
	t.Parallel()
	for _, b := range scenario.All() {
		for _, turn := range recorded(t, b.Fixture) {
			rows, extra := Check(rowsOf(turn), decisionLog(t, turn))
			require.Empty(t, extra, b.Title)
			for _, r := range rows {
				require.Empty(t, r.Mismatch, "%s: %s", b.Title, r.Tool)
			}
		}
	}
}

func TestARowAsTheCallRuns(t *testing.T) {
	t.Parallel()
	exception := scenario.Call{ID: "t1", Server: scenario.Server, Tool: claims.ToolRequestException,
		Input: map[string]any{"claim_id": "C-1311", "amount_usd": float64(900), "reason": "double billed"}}
	r := Of(exception, false)
	require.Equal(t, Row{ID: "t1", Tool: claims.ToolRequestException, Claim: "C-1311", Amount: 900, Refund: true,
		Who: WhoWaiting, Tone: ToneWait, Reason: "The gateway holds this call until a supervisor approves it in agent.security's Approvals page.",
		AgentReason: "double billed"}, r)

	refund := scenario.Call{ID: "t2", Server: scenario.Server, Tool: claims.ToolIssueRefund, Input: map[string]any{"claim_id": "C-1042", "amount_usd": float64(80)}}
	require.Equal(t, WhoRunning, Of(refund, false).Who)

	for out, who := range map[string]Who{
		"MCP error -32004: This call was refused by the security check.": WhoSecurityCheck,
		"REFUSED: no claim \"C-9\"":                                      WhoRefused,
		"POLICY UNAVAILABLE: the refund policy could not be checked":     WhoUnavailable,
		"Tool call rejected by admin":                                    WhoRejected,
		"Approval timed out":                                             WhoTimedOut,
		"MCP error -32009: re-consent required":                          WhoReconsent,
		"MCP error -32012: This MCP session is blocked (drift). Open a new MCP session and call gateway_register_session again.": WhoDrift,
		"MCP error -32009: Reconsent required: this session is now locked.":                                                      WhoReconsent,
		"MCP error -32012: This MCP session is blocked (admin). Open a new MCP session and call gateway_register_session again.": WhoSessionBlocked,
		"Permission denied: tool not allowed":                                    WhoGatewayDenied,
		"DENIED BY PERMIT: a refund of $80 on claim C-1042 is over the hard cap": WhoDenied,
	} {
		refund.Output, refund.IsError = out, true
		require.Equal(t, who, Of(refund, true).Who, out)
	}
	refund.Output, refund.IsError = "something broke", true
	require.Equal(t, WhoError, Of(refund, true).Who)
}

// A read's answer is customer data: the panel shows that it answered, not what it said.
func TestAReadShowsNoData(t *testing.T) {
	t.Parallel()
	r := Of(scenario.Call{ID: "t", Server: scenario.Server, Tool: claims.ToolLookupCustomer, Input: map[string]any{"customer_id": "CU-1001"},
		Output: `{"name":"J*** M***"}`}, true)
	require.Equal(t, WhoAnswered, r.Who)
	require.Empty(t, r.Reason)
	require.False(t, r.Refund)
}
