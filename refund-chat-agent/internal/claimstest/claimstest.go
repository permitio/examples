// Package claimstest replays a claims agent's recorded refund calls against a real claims server, for
// tests: the decision log the server keeps is then the one it would have kept on the recorded run.
package claimstest

import (
	"context"

	"refundagent/internal/claims"
	"refundagent/internal/permitpdp"
	"refundagent/internal/policy"
	"refundagent/internal/scenario"
)

// Policy answers as a PDP with the policy make setup writes (internal/policy).
type Policy struct{}

// Ask answers q as the policy would.
func (Policy) Ask(_ context.Context, q permitpdp.Question) (bool, error) {
	amount, _ := q.ResourceAttributes["amount"].(int)
	region, _ := q.ResourceAttributes["region"].(string)
	verification, _ := q.ResourceAttributes["verification"].(string)
	return policy.Allows(q.Action, region, verification, amount), nil
}

// Caller is whom replayed calls are for.
var Caller = claims.Caller{Human: "human|replay", Tenant: "acme-support"}

// New is a claims server on the default seed that asks Policy.
func New() (*claims.Service, error) {
	return claims.New(claims.DefaultSeed(), claims.Options{PDP: Policy{}, AgentUser: policy.AgentUser})
}

// ReachedServer reports whether a call's answer came from the claims server (it carries one of the
// server's marks), rather than from the gateway, which stopped it before the server.
func ReachedServer(c scenario.Call) bool {
	switch scenario.Classify(c) {
	case scenario.KindIssued, scenario.KindPermitDenied, scenario.KindRefused, scenario.KindPolicyUnavailable:
		return true
	}
	return false
}

// Replay makes svc decide each refund call that reached the claims server in the recording, in order.
func Replay(ctx context.Context, svc *claims.Service, calls []scenario.Call) {
	for _, c := range calls {
		if !c.IsRefund() || !ReachedServer(c) {
			continue
		}
		claim, _ := c.Input["claim_id"].(string)
		amount, _ := c.Amount()
		if c.Tool == claims.ToolRequestException {
			reason, _ := c.Input["reason"].(string)
			svc.RequestException(ctx, Caller, claims.ExceptionArgs{ClaimID: claim, AmountUSD: amount, Reason: reason})
			continue
		}
		region, _ := c.Input["region"].(string)
		svc.IssueRefund(ctx, Caller, claims.RefundArgs{ClaimID: claim, AmountUSD: amount, Region: region})
	}
}
