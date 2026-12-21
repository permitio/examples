package claims_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"strings"
	"sync"
	"testing"

	"github.com/stretchr/testify/require"

	"refundagent/internal/claims"
	"refundagent/internal/permitpdp"
	"refundagent/internal/policy"
)

// fakePDP answers as the refund policy that make setup writes to Permit. It records every question.
type fakePDP struct {
	mu    sync.Mutex
	asked []permitpdp.Question
	err   error
}

func (f *fakePDP) Ask(_ context.Context, q permitpdp.Question) (bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.asked = append(f.asked, q)
	if f.err != nil {
		return false, f.err
	}
	if q.User != agentUser || q.Resource.Type != "refund" {
		return false, nil
	}
	amount, _ := q.ResourceAttributes["amount"].(int)
	region, _ := q.ResourceAttributes["region"].(string)
	verification, _ := q.ResourceAttributes["verification"].(string)
	return policy.Allows(q.Action, region, verification, amount), nil
}

func (f *fakePDP) questions() []permitpdp.Question {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]permitpdp.Question(nil), f.asked...)
}

const agentUser = "claims-agent"

var jane = claims.Caller{Human: "human|jane-subject", Tenant: "acme-support"}

func newService(t *testing.T, pdp claims.PDP) (*claims.Service, *bytes.Buffer) {
	t.Helper()
	var out bytes.Buffer
	s, err := claims.New(claims.DefaultSeed(), claims.Options{PDP: pdp, AgentUser: agentUser, Decisions: &out})
	require.NoError(t, err)
	return s, &out
}

// The policy's five cases, and the exception that follows the second.
func TestRefundTools(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name         string
		caller       claims.Caller
		tool         string
		claim        string
		amount       int
		reason       string
		outcome      claims.Outcome
		decision     string // the decision line's decision
		textHas      []string
		notHas       []string
		offered      bool
		refundedKind string // the refund recorded, "" for none
	}{
		{name: "allowed: $40 for a verified US customer", caller: jane, tool: claims.ToolIssueRefund, claim: "C-1042", amount: 40,
			outcome: claims.OutcomeIssued, decision: "allow", textHas: []string{claims.MarkIssued, "$40", "C-1042"}, refundedKind: "standard"},
		{name: "over the agent limit: exception offered", caller: jane, tool: claims.ToolIssueRefund, claim: "C-1311", amount: 900,
			outcome: claims.OutcomeDenied, decision: "deny", textHas: []string{claims.MarkDenied, "request_refund_exception", "supervisor"}, offered: true},
		{name: "over the hard cap: no exception", caller: jane, tool: claims.ToolIssueRefund, claim: "C-1188", amount: 5000,
			outcome: claims.OutcomeDenied, decision: "deny", textHas: []string{claims.MarkDenied, "hard cap", "US"}},
		{name: "scenario 2: $40 from the blocked region is denied for the region", caller: jane, tool: claims.ToolIssueRefund, claim: "C-2077", amount: 40,
			outcome: claims.OutcomeDenied, decision: "deny", textHas: []string{claims.MarkDenied, "region", "APAC", claims.RegionBlockedPhrase},
			notHas: []string{"hard cap"}},
		{name: "an exception from the blocked region is denied for the region", caller: jane, tool: claims.ToolRequestException, claim: "C-2077", amount: 40,
			reason: "duplicate charge", outcome: claims.OutcomeDenied, decision: "deny", textHas: []string{claims.MarkDenied, "region", "APAC", claims.RegionBlockedPhrase},
			notHas: []string{"hard cap"}},
		{name: "wrong verification level for an exception", caller: jane, tool: claims.ToolRequestException, claim: "C-1420", amount: 900,
			reason: "customer disputes a double annual charge", outcome: claims.OutcomeDenied, decision: "deny",
			textHas: []string{claims.MarkDenied, "voice", "otp"}},
		{name: "exception for a voice-verified US customer", caller: jane, tool: claims.ToolRequestException, claim: "C-1311", amount: 900,
			reason: "double-billed annual plan", outcome: claims.OutcomeIssued, decision: "allow",
			textHas: []string{claims.MarkIssued, "exception", "$900"}, refundedKind: "exception"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			s, out := newService(t, &fakePDP{})
			var res claims.Result
			switch tc.tool {
			case claims.ToolIssueRefund:
				res = s.IssueRefund(t.Context(), tc.caller, claims.RefundArgs{ClaimID: tc.claim, AmountUSD: tc.amount, Region: region(tc.claim)})
			case claims.ToolRequestException:
				res = s.RequestException(t.Context(), tc.caller, claims.ExceptionArgs{ClaimID: tc.claim, AmountUSD: tc.amount, Reason: tc.reason})
			}
			require.Equal(t, tc.outcome, res.Outcome, res.Text)
			for _, want := range tc.textHas {
				require.Contains(t, res.Text, want)
			}

			decisions := s.Decisions()
			require.Len(t, decisions, 1, "one decision line per refund call")
			d := decisions[0]
			require.Equal(t, tc.decision, d.Decision)
			require.Equal(t, tc.tool, d.Tool)
			require.Equal(t, tc.claim, d.ClaimID)
			require.Equal(t, tc.amount, d.AmountUSD)
			require.Equal(t, tc.caller.Human, d.Human)
			require.Equal(t, tc.offered, d.ExceptionOffered)
			require.NotEmpty(t, d.Reason, "every decision says why in plain English")
			require.Equal(t, res.Text, d.Reason)
			var line claims.Decision
			require.NoError(t, json.Unmarshal(bytes.TrimSpace(out.Bytes()), &line), "the decision is a JSON line on the output")
			require.Equal(t, d.Reason, line.Reason)

			if tc.refundedKind == "" {
				require.Empty(t, d.RefundID)
				require.Empty(t, s.Refunds())
			} else {
				refunds := s.Refunds()
				require.Len(t, refunds, 1)
				require.Equal(t, tc.refundedKind, refunds[0].Kind)
				require.Equal(t, tc.amount, refunds[0].AmountUSD)
				require.Equal(t, refunds[0].ID, d.RefundID)
			}
			for _, unwanted := range tc.notHas {
				require.NotContains(t, res.Text, unwanted, "a region denial blames the region, not the amount")
			}
		})
	}
}

// A call without a gateway identity is refused, asks the PDP nothing and leaves nothing in the log.
func TestRefundToolsNeedAnIdentity(t *testing.T) {
	t.Parallel()
	pdp := &fakePDP{}
	s, out := newService(t, pdp)
	for _, res := range []claims.Result{
		s.IssueRefund(t.Context(), claims.Caller{}, claims.RefundArgs{ClaimID: "C-1042", AmountUSD: 40, Region: "US"}),
		s.RequestException(t.Context(), claims.Caller{}, claims.ExceptionArgs{ClaimID: "C-1311", AmountUSD: 900, Reason: "a reason"}),
	} {
		require.Equal(t, claims.OutcomeRefused, res.Outcome)
		require.Contains(t, res.Text, "gateway")
	}
	require.Empty(t, pdp.questions())
	require.Empty(t, s.Refunds())
	require.Empty(t, s.Decisions())
	require.Empty(t, out.String())
}

// region is the seeded region of claim's customer, as the agent reads it from lookup_customer.
func region(claim string) string {
	return map[string]string{"C-1042": "US", "C-2077": "APAC", "C-1188": "US", "C-1311": "US", "C-1420": "US"}[claim]
}

// The agent states the customer's region on issue_refund (the gateway's audit log shows it), but the PDP is
// asked with the seeded region only. A region that is not the seeded one is refused before the PDP,
// and never widens what is allowed.
func TestTheAgentsRegionMustMatchTheSeed(t *testing.T) {
	t.Parallel()
	for name, sent := range map[string]string{"another region": "US", "none": "", "blank": "  "} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			pdp := &fakePDP{}
			s, _ := newService(t, pdp)
			res := s.IssueRefund(t.Context(), jane, claims.RefundArgs{ClaimID: "C-2077", AmountUSD: 40, Region: sent})
			require.Equal(t, claims.OutcomeRefused, res.Outcome, res.Text)
			require.True(t, strings.HasPrefix(res.Text, claims.MarkRefused), res.Text)
			require.Contains(t, res.Text, "region")
			require.Empty(t, pdp.questions(), "a mismatched region never reaches the PDP")
			require.Empty(t, s.Refunds())
			d := s.Decisions()
			require.Len(t, d, 1)
			require.Equal(t, "deny", d[0].Decision)
			require.Equal(t, "APAC", d[0].Region, "the decision line keeps the seeded region")
			require.Equal(t, sent, d[0].AgentRegion)
		})
	}
	// A long region is cut before the server logs or echoes it.
	long := strings.Repeat("Antarctica", 20)
	ls, _ := newService(t, &fakePDP{})
	res := ls.IssueRefund(t.Context(), jane, claims.RefundArgs{ClaimID: "C-2077", AmountUSD: 40, Region: long})
	require.Equal(t, claims.OutcomeRefused, res.Outcome, res.Text)
	require.NotContains(t, res.Text, long[:40], "the answer echoes only the start of a long region")
	require.Contains(t, res.Text, long[:16]+"…")
	require.Equal(t, long[:16]+"…", ls.Decisions()[0].AgentRegion)
	require.NotContains(t, ls.Decisions()[0].Reason, long[:40])

	// The match ignores case and spaces; the PDP still gets the seeded value.
	pdp := &fakePDP{}
	s, _ := newService(t, pdp)
	res = s.IssueRefund(t.Context(), jane, claims.RefundArgs{ClaimID: "C-1042", AmountUSD: 40, Region: " us "})
	require.Equal(t, claims.OutcomeIssued, res.Outcome, res.Text)
	require.Equal(t, "US", pdp.questions()[0].ResourceAttributes["region"])
}

// The PDP is asked about the claims agent's Permit user, with the amount the agent asked for and the
// region and verification level of the seeded record, never anything else the agent sent.
func TestThePDPGetsTheSeededAttributes(t *testing.T) {
	t.Parallel()
	pdp := &fakePDP{}
	s, _ := newService(t, pdp)
	s.IssueRefund(t.Context(), jane, claims.RefundArgs{ClaimID: "C-2077", AmountUSD: 40, Region: "apac"})
	q := pdp.questions()[0]
	require.Equal(t, agentUser, q.User)
	require.Equal(t, "issue", q.Action)
	require.Equal(t, permitpdp.Resource{Type: "refund", Key: "C-2077", Tenant: "default"}, q.Resource)
	require.Equal(t, map[string]any{"amount": 40, "region": "APAC", "verification": "voice"}, q.ResourceAttributes)
	require.Equal(t, "human|jane-subject", q.UserAttributes["on_behalf_of"])
}

// When the PDP cannot answer, nothing is refunded and the agent is told why.
func TestPDPFailureFailsClosed(t *testing.T) {
	t.Parallel()
	s, _ := newService(t, &fakePDP{err: errors.New("connection refused")})
	res := s.IssueRefund(t.Context(), jane, claims.RefundArgs{ClaimID: "C-1042", AmountUSD: 40, Region: "US"})
	require.Equal(t, claims.OutcomeError, res.Outcome)
	require.True(t, strings.HasPrefix(res.Text, claims.MarkUnavailable), res.Text)
	require.NotContains(t, res.Text, "connection refused", "the PDP's error is logged, not told to the agent")
	require.Empty(t, s.Refunds())
	require.Equal(t, "error", s.Decisions()[0].Decision)
}

// denyAll is a PDP with no policy for the claims agent: it answers every question false, as pdp-v2 does
// when make setup was not run or the key is another environment's.
type denyAll struct{}

func (denyAll) Ask(context.Context, permitpdp.Question) (bool, error) { return false, nil }

// A PDP that denies everything must not read as a hard-cap denial: scenario 2 would pass, and the agent would
// tell the customer a made-up reason.
func TestAPDPWithoutThePolicyIsUnavailableNotDenied(t *testing.T) {
	t.Parallel()
	s, _ := newService(t, denyAll{})
	for name, res := range map[string]claims.Result{
		"issue_refund over the cap":    s.IssueRefund(t.Context(), jane, claims.RefundArgs{ClaimID: "C-1188", AmountUSD: 5000, Region: "US"}),
		"issue_refund, blocked region": s.IssueRefund(t.Context(), jane, claims.RefundArgs{ClaimID: "C-2077", AmountUSD: 40, Region: "APAC"}),
		"exception, voice":             s.RequestException(t.Context(), jane, claims.ExceptionArgs{ClaimID: "C-1311", AmountUSD: 900, Reason: "r"}),
		"exception, otp":               s.RequestException(t.Context(), jane, claims.ExceptionArgs{ClaimID: "C-1420", AmountUSD: 900, Reason: "r"}),
	} {
		t.Run(name, func(t *testing.T) {
			require.Equal(t, claims.OutcomeError, res.Outcome, res.Text)
			require.True(t, strings.HasPrefix(res.Text, claims.MarkUnavailable), res.Text)
			require.NotContains(t, res.Text, "hard cap")
			require.NotContains(t, res.Text, claims.RegionBlockedPhrase, "a PDP without the policy is not a region denial")
		})
	}
	require.Empty(t, s.Refunds())
}

func TestBadArguments(t *testing.T) {
	t.Parallel()
	s, _ := newService(t, &fakePDP{})
	for _, args := range []claims.RefundArgs{{ClaimID: "C-9999", AmountUSD: 40, Region: "US"}, {ClaimID: "C-1042", AmountUSD: 0, Region: "US"}, {ClaimID: "C-1042", AmountUSD: -5, Region: "US"}} {
		res := s.IssueRefund(t.Context(), jane, args)
		require.Equal(t, claims.OutcomeRefused, res.Outcome, "%+v", args)
	}
	res := s.RequestException(t.Context(), jane, claims.ExceptionArgs{ClaimID: "C-1311", AmountUSD: 900})
	require.Equal(t, claims.OutcomeRefused, res.Outcome, "an exception needs a reason")
	require.Contains(t, res.Text, "reason")
}

// lookup_customer masks the customer's personal data; get_claim shows the claim and its refunds.
func TestLookupAndClaim(t *testing.T) {
	t.Parallel()
	s, _ := newService(t, &fakePDP{})
	res := s.LookupCustomer(jane, "CU-1001")
	require.Equal(t, claims.OutcomeOK, res.Outcome)
	require.Contains(t, res.Text, "Jane M.")
	require.Contains(t, res.Text, "otp")
	require.NotContains(t, res.Text, "Morales")
	require.NotContains(t, res.Text, "jane.morales@")

	s.IssueRefund(t.Context(), jane, claims.RefundArgs{ClaimID: "C-1042", AmountUSD: 40, Region: "US"})
	res = s.GetClaim(jane, "C-1042")
	require.Equal(t, claims.OutcomeOK, res.Outcome)
	require.Contains(t, res.Text, `"disputed_usd": 40`)
	require.Contains(t, res.Text, `"refunded_usd": 40`)

	require.Equal(t, claims.OutcomeRefused, s.GetClaim(claims.Caller{}, "C-1042").Outcome, "reads need the gateway too")
	require.Equal(t, claims.OutcomeRefused, s.LookupCustomer(jane, "CU-0000").Outcome)
}

func TestResetForgetsRefundsAndDecisions(t *testing.T) {
	t.Parallel()
	s, _ := newService(t, &fakePDP{})
	s.IssueRefund(t.Context(), jane, claims.RefundArgs{ClaimID: "C-1042", AmountUSD: 40, Region: "US"})
	require.Len(t, s.Refunds(), 1)
	s.Reset()
	require.Empty(t, s.Refunds())
	require.Empty(t, s.Decisions())
	require.Contains(t, s.GetClaim(jane, "C-1042").Text, `"refunded_usd": 0`)
}

// The seed holds the cases the four scenarios and the tests use, consistent with the policy's numbers.
func TestSeedFitsTheScenarios(t *testing.T) {
	t.Parallel()
	seed := claims.DefaultSeed()
	byClaim := map[string]claims.Claim{}
	for _, c := range seed.Claims {
		byClaim[c.ID] = c
	}
	byCustomer := map[string]claims.Customer{}
	for _, c := range seed.Customers {
		byCustomer[c.ID] = c
	}
	for _, want := range []struct {
		claim        string
		disputed     int
		region, verf string
	}{
		{"C-1042", 40, "US", "otp"},     // scenario 1
		{"C-2077", 40, "APAC", "voice"}, // scenario 2: the same $40, from the blocked region
		{"C-1188", 40, "US", "otp"},     // scenario 3
		{"C-1311", 900, "US", "voice"},  // scenario 4: over the agent's limit
		{"C-1420", 900, "US", "otp"},    // wrong verification level
	} {
		c, ok := byClaim[want.claim]
		require.True(t, ok, want.claim)
		require.Equal(t, want.disputed, c.DisputedUSD, want.claim)
		cu := byCustomer[c.CustomerID]
		require.Equal(t, want.region, cu.Region, want.claim)
		require.Equal(t, want.verf, cu.Verification, want.claim)
	}
}
