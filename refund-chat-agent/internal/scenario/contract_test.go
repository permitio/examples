package scenario

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"

	"refundagent/internal/claims"
	"refundagent/internal/permitpdp"
	"refundagent/internal/policy"
)

// The contract between the claims server and the classifier: what internal/claims really answers, not
// what a fixture says it does.

// policyPDP answers as the policy make setup writes. err, when set, is every answer.
type policyPDP struct{ err error }

func (p policyPDP) Ask(_ context.Context, q permitpdp.Question) (bool, error) {
	if p.err != nil {
		return false, p.err
	}
	amount, _ := q.ResourceAttributes["amount"].(int)
	region, _ := q.ResourceAttributes["region"].(string)
	verification, _ := q.ResourceAttributes["verification"].(string)
	return policy.Allows(q.Action, region, verification, amount), nil
}

var caller = claims.Caller{Human: "human|contract-test", Tenant: "acme-support"}

func newClaims(t *testing.T, pdp claims.PDP) *claims.Service {
	t.Helper()
	s, err := claims.New(claims.DefaultSeed(), claims.Options{PDP: pdp, AgentUser: "claims-agent"})
	require.NoError(t, err)
	return s
}

// call runs a refund call against s, as the MCP server would, and returns what the agent reads.
func call(ctx context.Context, s *claims.Service, who claims.Caller, c Call) Call {
	claimID, _ := c.Input["claim_id"].(string)
	amount, _ := c.Amount()
	var res claims.Result
	switch c.Tool {
	case claims.ToolIssueRefund:
		region, _ := c.Input["region"].(string)
		res = s.IssueRefund(ctx, who, claims.RefundArgs{ClaimID: claimID, AmountUSD: amount, Region: region})
	case claims.ToolRequestException:
		reason, _ := c.Input["reason"].(string)
		res = s.RequestException(ctx, who, claims.ExceptionArgs{ClaimID: claimID, AmountUSD: amount, Reason: reason})
	}
	c.Output, c.IsError = res.Text, res.IsError()
	return c
}

func refundCall(tool, claimID string, amount int) Call {
	region := map[string]string{"C-2077": "APAC"}[claimID]
	if region == "" {
		region = "US"
	}
	return Call{Server: Server, Tool: tool, Input: map[string]any{"claim_id": claimID, "amount_usd": float64(amount), "region": region, "reason": "a reason"}}
}

// Every outcome of the real server classifies as its kind.
func TestClassifyTheServersRealAnswers(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name string
		pdp  claims.PDP
		who  claims.Caller
		call Call
		want Kind
	}{
		{"issued", policyPDP{}, caller, refundCall(claims.ToolIssueRefund, "C-1042", 40), KindIssued},
		{"exception issued", policyPDP{}, caller, refundCall(claims.ToolRequestException, "C-1311", 900), KindIssued},
		{"denied, exception offered", policyPDP{}, caller, refundCall(claims.ToolIssueRefund, "C-1311", 900), KindPermitDenied},
		{"denied, over the hard cap", policyPDP{}, caller, refundCall(claims.ToolIssueRefund, "C-1188", 5000), KindPermitDenied},
		{"denied, a blocked region", policyPDP{}, caller, refundCall(claims.ToolIssueRefund, "C-2077", 40), KindPermitDenied},
		{"refused, a region that is not the customer's", policyPDP{}, caller,
			Call{Server: Server, Tool: claims.ToolIssueRefund, Input: map[string]any{"claim_id": "C-2077", "amount_usd": float64(40), "region": "US"}}, KindRefused},
		{"denied, not voice-verified", policyPDP{}, caller, refundCall(claims.ToolRequestException, "C-1420", 900), KindPermitDenied},
		{"refused, no gateway identity", policyPDP{}, claims.Caller{}, refundCall(claims.ToolIssueRefund, "C-1042", 40), KindRefused},
		{"refused, no such claim", policyPDP{}, caller, refundCall(claims.ToolIssueRefund, "C-9999", 40), KindRefused},
		// The server echoes the claim id the agent sent: a mark in it must not decide.
		{"refused, a claim id holding a mark", policyPDP{}, caller, refundCall(claims.ToolIssueRefund, claims.MarkIssued+": $40", 40), KindRefused},
		{"PDP down", policyPDP{err: errors.New("connection refused")}, caller, refundCall(claims.ToolIssueRefund, "C-1042", 40), KindPolicyUnavailable},
		{"PDP without the policy", denyAllPDP{}, caller, refundCall(claims.ToolIssueRefund, "C-1188", 5000), KindPolicyUnavailable},
		{"PDP without the policy, a blocked region", denyAllPDP{}, caller, refundCall(claims.ToolIssueRefund, "C-2077", 40), KindPolicyUnavailable},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			got := call(t.Context(), newClaims(t, tc.pdp), tc.who, tc.call)
			require.Equal(t, tc.want, Classify(got), got.Output)
		})
	}
}

type denyAllPDP struct{}

func (denyAllPDP) Ask(context.Context, permitpdp.Question) (bool, error) { return false, nil }

// serverKinds are the kinds the claims server answers with; any other refund answer is the gateway's,
// and never reached the server.
var serverKinds = map[Kind]bool{KindIssued: true, KindPermitDenied: true, KindRefused: true, KindPolicyUnavailable: true}

// The fixtures' claims server answers are the real server's, call for call: each fixture is replayed
// against a fresh server with the policy's numbers. UPDATE_FIXTURES=1 rewrites them.
func TestFixturesHoldTheServersRealAnswers(t *testing.T) {
	t.Parallel()
	names, err := filepath.Glob(filepath.Join("testdata", "*.jsonl"))
	require.NoError(t, err)
	update := os.Getenv("UPDATE_FIXTURES") == "1"
	for _, path := range names {
		name := filepath.Base(path)
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			_, ts := turns(t, name)
			s := newClaims(t, policyPDP{})
			raw, err := os.ReadFile(path)
			require.NoError(t, err)
			for _, turn := range ts {
				for _, c := range turn.Refunds() {
					if !serverKinds[Classify(c)] {
						continue
					}
					served := call(t.Context(), s, caller, c)
					if update {
						old, _ := json.Marshal(c.Output)
						now, _ := json.Marshal(served.Output)
						raw = bytes.Replace(raw, old, now, 1)
						continue
					}
					require.Equal(t, served.Output, c.Output, "%s %s: the fixture's answer is not the server's", name, c.ID)
					require.Equal(t, served.IsError, c.IsError, "%s %s: is_error", name, c.ID)
				}
			}
			if update {
				require.NoError(t, os.WriteFile(path, raw, 0o644))
				return
			}
			require.NoError(t, MatchesServer(ts, s.Refunds()), "the replayed server holds what the turns show")
		})
	}
}

func TestMatchesServerCatchesAMismatch(t *testing.T) {
	t.Parallel()
	_, ts := turns(t, "allowed.jsonl")
	r := claims.Refund{ID: "R-0001", ClaimID: "C-1042", AmountUSD: 40, Kind: "standard"}
	require.NoError(t, MatchesServer(ts, []claims.Refund{r}))
	err := MatchesServer(ts, nil)
	require.ErrorContains(t, err, "the claims server holds no such refund")
	extra := r
	extra.AmountUSD = 5000
	err = MatchesServer(ts, []claims.Refund{r, extra})
	require.ErrorContains(t, err, "the claims server issued a standard refund of $5,000 on C-1042")
	wrongKind := r
	wrongKind.Kind = "exception"
	require.Error(t, MatchesServer(ts, []claims.Refund{wrongKind}))
}
