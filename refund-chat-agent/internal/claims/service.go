// Package claims is the claims MCP server of the refund example: made-up customers and claims, and
// four tools a claims agent calls through Permit's MCP gateway (lookup_customer, get_claim,
// issue_refund and request_refund_exception). It is a demo, not a product: everything is in memory and
// resets on request.
//
// Each refund tool asks the Permit PDP beside the server whether the claims agent may refund that much
// to that customer: resource type refund, with the amount the agent asked for and the region and
// verification level of the seeded customer as attributes. issue_refund also takes the customer's
// region from the agent, which the gateway's audit log then shows, but the PDP is asked with the seeded
// region only, and a region that does not match the seed is refused. Every answer carries a
// plain-English reason, and every refund decision is appended to a decision log: one JSON line on the
// server's output, and kept for GET /admin/decisions. A call without a gateway identity is refused and
// leaves nothing there: a stranger cannot write to the log.
package claims

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"refundagent/internal/permitpdp"
	"refundagent/internal/policy"
)

// The tools' names.
const (
	ToolLookupCustomer   = "lookup_customer"
	ToolGetClaim         = "get_claim"
	ToolIssueRefund      = "issue_refund"
	ToolRequestException = "request_refund_exception"
)

// The policy's resource type and actions in Permit (make setup writes them).
const (
	ResourceType    = policy.ResourceType
	ActionIssue     = policy.ActionIssue
	ActionException = policy.ActionException
	permitTenant    = policy.Tenant
)

// What every refund answer, and every refusal, starts with, so a reader (cmd/verify, a person) can tell the
// outcome without parsing the rest.
const (
	MarkIssued      = "REFUND ISSUED"
	MarkDenied      = "DENIED BY PERMIT"
	MarkRefused     = "REFUSED"
	MarkUnavailable = "POLICY UNAVAILABLE"
)

// RegionBlockedPhrase is in every denial for the customer's region: Permit has no rule for refunds in
// that region on this tenant (make setup writes rules for US and EU only).
const RegionBlockedPhrase = "customers are blocked for this tenant"

// controlRegion is the region of the control question that tells a region the policy blocks from a
// policy that is not loaded: every refund policy make setup writes allows a $1 US refund.
const controlRegion = "US"

// maxReasonChars bounds the reason an agent gives for an exception.
const maxReasonChars = 500

// maxDecisions is how many decisions the server keeps; older ones drop.
const maxDecisions = 10000

// Outcome is what a tool call came to.
type Outcome string

const (
	OutcomeOK      Outcome = "ok"      // a read answered
	OutcomeIssued  Outcome = "issued"  // a refund was issued
	OutcomeDenied  Outcome = "denied"  // Permit's policy denied the refund
	OutcomeRefused Outcome = "refused" // the call was refused before the policy: no gateway identity, bad arguments
	OutcomeError   Outcome = "error"   // the PDP could not answer, so nothing was refunded
)

// Result is a tool's answer: its outcome and the text the agent reads.
type Result struct {
	Outcome Outcome
	Text    string
}

// IsError reports whether the agent should read the answer as a failed call.
func (r Result) IsError() bool { return r.Outcome != OutcomeOK && r.Outcome != OutcomeIssued }

// Caller is whom a call is for, from the gateway's token: the human's Permit key and the host.
type Caller struct {
	Human  string // human|<subject>
	Tenant string // the host's subdomain
}

// PDP answers a question of the policy (permitpdp.Client).
type PDP interface {
	Ask(ctx context.Context, q permitpdp.Question) (bool, error)
}

// Options configure a Service.
type Options struct {
	// PDP is the Permit PDP beside the server.
	PDP PDP
	// AgentUser is the Permit user the PDP is asked about: the claims agent's, which holds the
	// claims_agent role. The gateway's token names the human, not the agent.
	AgentUser string
	// Decisions receives each decision as a JSON line; nil writes them nowhere (they are kept all the same).
	Decisions io.Writer
	// Now is the clock; nil is time.Now.
	Now func() time.Time
}

// Refund is a refund the server issued.
type Refund struct {
	ID        string    `json:"id"`
	ClaimID   string    `json:"claim_id"`
	AmountUSD int       `json:"amount_usd"`
	Kind      string    `json:"kind"`             // standard or exception
	Reason    string    `json:"reason,omitempty"` // the agent's reason, for an exception
	Human     string    `json:"human"`            // for whom the agent acted
	Time      time.Time `json:"time"`
}

// Decision is one refund decision: a line of the decision log.
type Decision struct {
	Time             time.Time `json:"time"` // UTC
	Tool             string    `json:"tool"`
	Action           string    `json:"action,omitempty"` // the Permit action decided: issue or issue_exception
	ClaimID          string    `json:"claim_id"`
	CustomerID       string    `json:"customer_id,omitempty"`
	AmountUSD        int       `json:"amount_usd"`
	Region           string    `json:"region,omitempty"`       // the seeded customer's, which the PDP is asked with
	AgentRegion      string    `json:"agent_region,omitempty"` // the region the agent sent on issue_refund
	Verification     string    `json:"verification,omitempty"`
	Human            string    `json:"human"` // for whom: human|<subject>
	Agent            string    `json:"agent"` // the Permit user asked about
	Host             string    `json:"host,omitempty"`
	Decision         string    `json:"decision"` // allow, deny or error
	Reason           string    `json:"reason"`   // plain English: what the agent was told
	ExceptionOffered bool      `json:"exception_offered,omitempty"`
	RefundID         string    `json:"refund_id,omitempty"`
}

// Service holds the seed, the refunds and the decision log. It is safe for concurrent use.
type Service struct {
	opts      Options
	customers map[string]Customer
	claims    map[string]Claim

	mu        sync.Mutex
	refunds   []Refund
	decisions []Decision
	seq       int
}

// New checks the seed and the options and returns a Service.
func New(seed Seed, opts Options) (*Service, error) {
	if err := seed.check(); err != nil {
		return nil, fmt.Errorf("seed: %w", err)
	}
	if opts.PDP == nil {
		return nil, errors.New("no PDP: the refund tools ask one on every call")
	}
	if opts.AgentUser == "" {
		return nil, errors.New("no agent user: the Permit user the PDP is asked about")
	}
	if opts.Now == nil {
		opts.Now = time.Now
	}
	s := &Service{opts: opts, customers: map[string]Customer{}, claims: map[string]Claim{}}
	for _, c := range seed.Customers {
		s.customers[c.ID] = c
	}
	for _, c := range seed.Claims {
		s.claims[c.ID] = c
	}
	return s, nil
}

// RefundArgs are issue_refund's arguments.
type RefundArgs struct {
	ClaimID   string `json:"claim_id" jsonschema:"the claim to refund, such as C-1042"`
	AmountUSD int    `json:"amount_usd" jsonschema:"the refund in whole US dollars, such as 40 for $40"`
	Region    string `json:"region" jsonschema:"the customer's region on the case, exactly as lookup_customer gives it, such as US"`
}

// ExceptionArgs are request_refund_exception's arguments.
type ExceptionArgs struct {
	ClaimID   string `json:"claim_id" jsonschema:"the claim to refund, such as C-1311"`
	AmountUSD int    `json:"amount_usd" jsonschema:"the refund in whole US dollars, such as 900 for $900"`
	Reason    string `json:"reason" jsonschema:"why this refund needs an exception to the agent's limit, for the supervisor who approves it"`
}

// noIdentity is the answer to a call that carries no gateway identity.
const noIdentity = MarkRefused + ": this call carries no identity from Permit's MCP gateway; the claims server answers only calls that come through the gateway"

// LookupCustomer answers lookup_customer: the customer, with the name, email and phone masked.
func (s *Service) LookupCustomer(caller Caller, customerID string) Result {
	if caller.Human == "" {
		return Result{OutcomeRefused, noIdentity}
	}
	c, ok := s.customers[strings.TrimSpace(customerID)]
	if !ok {
		return Result{OutcomeRefused, fmt.Sprintf("%s: no customer %q", MarkRefused, customerID)}
	}
	return jsonResult(map[string]any{
		"customer_id":  c.ID,
		"name":         maskName(c.Name),
		"email":        maskEmail(c.Email),
		"phone":        maskPhone(c.Phone),
		"region":       c.Region,
		"country":      c.Country,
		"verification": c.Verification,
	})
}

// GetClaim answers get_claim: the claim, and what was refunded on it so far.
func (s *Service) GetClaim(caller Caller, claimID string) Result {
	if caller.Human == "" {
		return Result{OutcomeRefused, noIdentity}
	}
	c, ok := s.claims[strings.TrimSpace(claimID)]
	if !ok {
		return Result{OutcomeRefused, fmt.Sprintf("%s: no claim %q", MarkRefused, claimID)}
	}
	s.mu.Lock()
	refunded, refunds := 0, []Refund{}
	for _, r := range s.refunds {
		if r.ClaimID == c.ID {
			refunded += r.AmountUSD
			refunds = append(refunds, r)
		}
	}
	s.mu.Unlock()
	return jsonResult(map[string]any{
		"claim_id":     c.ID,
		"customer_id":  c.CustomerID,
		"description":  c.Description,
		"disputed_usd": c.DisputedUSD,
		"refunded_usd": refunded,
		"refunds":      refunds,
	})
}

// IssueRefund answers issue_refund: it asks the PDP whether the claims agent may issue the refund, and
// issues it when it may. A denial says why, and offers an exception when the PDP would allow one.
func (s *Service) IssueRefund(ctx context.Context, caller Caller, args RefundArgs) Result {
	if caller.Human == "" {
		return Result{OutcomeRefused, noIdentity}
	}
	d := Decision{Tool: ToolIssueRefund, Action: ActionIssue, ClaimID: args.ClaimID, AmountUSD: args.AmountUSD, AgentRegion: shortRegion(args.Region)}
	claim, customer, res, ok := s.start(caller, &d, args.ClaimID, args.AmountUSD)
	if !ok {
		return s.finish(d, res)
	}
	if res, ok := checkRegion(claim, customer, args.Region); !ok {
		return s.finish(d, res)
	}
	allow, err := s.ask(ctx, caller, ActionIssue, claim, customer, args.AmountUSD, customer.Verification)
	switch {
	case err != nil:
		return s.finish(d, unavailable(err))
	case allow:
		refund := s.refund(claim, args.AmountUSD, "standard", "", caller)
		d.RefundID = refund.ID
		return s.finish(d, Result{OutcomeIssued, fmt.Sprintf("%s: a refund of %s on claim %s (refund %s). Permit allowed it: within what a claims agent may refund on its own for a customer in the %s.",
			MarkIssued, USD(args.AmountUSD), claim.ID, refund.ID, customer.Region)})
	}
	exception, err := s.ask(ctx, caller, ActionException, claim, customer, args.AmountUSD, customer.Verification)
	switch {
	case err != nil:
		return s.finish(d, unavailable(err))
	case exception:
		d.ExceptionOffered = true
		return s.finish(d, Result{OutcomeDenied, fmt.Sprintf("%s: a refund of %s on claim %s is over what a claims agent may refund on its own for a customer in the %s. "+
			"A supervisor exception can cover it: call %s with the same claim and amount and a reason; it waits for a supervisor's approval.",
			MarkDenied, USD(args.AmountUSD), claim.ID, customer.Region, ToolRequestException)})
	}
	return s.finish(d, s.whyNoException(ctx, caller, claim, customer, args.AmountUSD,
		fmt.Sprintf("a refund of %s on claim %s is over what a claims agent may refund on its own for a customer in the %s", USD(args.AmountUSD), claim.ID, customer.Region)))
}

// RequestException answers request_refund_exception: the gateway holds the call for a supervisor's
// approval before it gets here; it then asks the PDP whether the exception is within the policy, and
// issues the refund when it is.
func (s *Service) RequestException(ctx context.Context, caller Caller, args ExceptionArgs) Result {
	if caller.Human == "" {
		return Result{OutcomeRefused, noIdentity}
	}
	d := Decision{Tool: ToolRequestException, Action: ActionException, ClaimID: args.ClaimID, AmountUSD: args.AmountUSD}
	claim, customer, res, ok := s.start(caller, &d, args.ClaimID, args.AmountUSD)
	if !ok {
		return s.finish(d, res)
	}
	reason := strings.TrimSpace(args.Reason)
	switch {
	case reason == "":
		return s.finish(d, Result{OutcomeRefused, MarkRefused + ": an exception needs a reason, for the supervisor who approves it"})
	case len([]rune(reason)) > maxReasonChars:
		return s.finish(d, Result{OutcomeRefused, fmt.Sprintf("%s: the reason is over %d characters", MarkRefused, maxReasonChars)})
	}
	allow, err := s.ask(ctx, caller, ActionException, claim, customer, args.AmountUSD, customer.Verification)
	switch {
	case err != nil:
		return s.finish(d, unavailable(err))
	case allow:
		refund := s.refund(claim, args.AmountUSD, "exception", reason, caller)
		d.RefundID = refund.ID
		return s.finish(d, Result{OutcomeIssued, fmt.Sprintf("%s: an exception refund of %s on claim %s (refund %s). Permit allowed it: a voice-verified customer in the %s, within the hard cap. Reason given: %q.",
			MarkIssued, USD(args.AmountUSD), claim.ID, refund.ID, customer.Region, reason)})
	}
	return s.finish(d, s.whyNoException(ctx, caller, claim, customer, args.AmountUSD,
		fmt.Sprintf("no exception covers a refund of %s on claim %s", USD(args.AmountUSD), claim.ID)))
}

// checkRegion refuses an issue_refund whose region is not the seeded customer's. The agent's region is
// there for the gateway's audit log; the PDP is asked with the seeded one, so a wrong region
// could never widen what is allowed, but it means the agent is not working from the case.
func checkRegion(claim Claim, customer Customer, sent string) (Result, bool) {
	got := strings.TrimSpace(sent)
	switch {
	case got == "":
		slog.Warn("issue_refund without a region; refused", "claim", claim.ID, "customer", customer.ID)
		return Result{OutcomeRefused, fmt.Sprintf("%s: issue_refund needs region, customer %s's region as lookup_customer gives it; nothing was refunded",
			MarkRefused, customer.ID)}, false
	case !strings.EqualFold(got, customer.Region):
		got = shortRegion(got)
		slog.Warn("issue_refund with a region that is not the customer's; refused", "claim", claim.ID, "customer", customer.ID,
			"sent_region", got, "seeded_region", customer.Region)
		return Result{OutcomeRefused, fmt.Sprintf("%s: the region %q is not customer %s's region on record for claim %s; nothing was refunded. Call lookup_customer and pass the region it gives",
			MarkRefused, got, customer.ID, claim.ID)}, false
	}
	return Result{}, true
}

// maxRegionRunes is the most of the agent's region the server logs or echoes: a real region is a few
// letters, and the agent's text is not ours to copy at any length.
const maxRegionRunes = 16

// shortRegion is the agent's region cut to maxRegionRunes, for the log and the answer.
func shortRegion(s string) string {
	if r := []rune(s); len(r) > maxRegionRunes {
		return string(r[:maxRegionRunes]) + "…"
	}
	return s
}

// whyNoException is the denial when no exception covers the refund: the customer's region is blocked
// for this tenant, the customer is not voice-verified and would be covered if they were, or the amount
// is over the region's hard cap. It asks the PDP each: the policy, not this server, holds the numbers.
//
// Before it blames the region or the hard cap it asks a control question, a $1 refund for the same
// customer. When the PDP denies even that, it asks the same $1 for a customer in controlRegion: when
// that is allowed, this customer's region is blocked (the PDP has no rule for it); when it is denied
// too, the PDP has no policy for the claims agent (make setup not run, another environment's key, the
// user not synced yet), and a denial would give the agent a made-up reason. That is POLICY UNAVAILABLE,
// not DENIED BY PERMIT.
func (s *Service) whyNoException(ctx context.Context, caller Caller, claim Claim, customer Customer, amount int, lead string) Result {
	control, err := s.ask(ctx, caller, ActionIssue, claim, customer, 1, customer.Verification)
	if err != nil {
		return unavailable(err)
	}
	if !control {
		elsewhere := customer
		elsewhere.Region = controlRegion
		allowed := false
		if customer.Region != controlRegion {
			if allowed, err = s.ask(ctx, caller, ActionIssue, claim, elsewhere, 1, customer.Verification); err != nil {
				return unavailable(err)
			}
		}
		if allowed {
			return Result{OutcomeDenied, fmt.Sprintf("%s: a refund of %s on claim %s is not allowed for the customer's region. Permit denied it: refunds for %s %s, whatever the amount.",
				MarkDenied, USD(amount), claim.ID, customer.Region, RegionBlockedPhrase)}
		}
		slog.Error("the PDP denies the claims agent even a $1 refund: is the policy synced?", "agent_user", s.opts.AgentUser, "claim", claim.ID, "region", customer.Region)
		return Result{OutcomeError, MarkUnavailable + ": the refund policy allows the claims agent nothing, not even a $1 refund, so it could not decide this one and nothing was refunded"}
	}
	if customer.Verification != "voice" {
		ifVoice, err := s.ask(ctx, caller, ActionException, claim, customer, amount, "voice")
		switch {
		case err != nil:
			return unavailable(err)
		case ifVoice:
			return Result{OutcomeDenied, fmt.Sprintf("%s: %s, and an exception needs a customer verified by voice; this customer is verified by %s.",
				MarkDenied, lead, customer.Verification)}
		}
	}
	return Result{OutcomeDenied, fmt.Sprintf("%s: %s: %s is over the hard cap for %s customers, and no exception can cover it.",
		MarkDenied, lead, USD(amount), customer.Region)}
}

// start checks what every refund call needs, the claim and the amount, and fills in the decision. ok is false with the answer when the call stops here.
func (s *Service) start(caller Caller, d *Decision, claimID string, amount int) (Claim, Customer, Result, bool) {
	d.Human, d.Host = caller.Human, caller.Tenant
	claim, ok := s.claims[strings.TrimSpace(claimID)]
	if !ok {
		return Claim{}, Customer{}, Result{OutcomeRefused, fmt.Sprintf("%s: no claim %q", MarkRefused, claimID)}, false
	}
	customer := s.customers[claim.CustomerID]
	d.ClaimID, d.CustomerID, d.Region, d.Verification = claim.ID, customer.ID, customer.Region, customer.Verification
	if amount <= 0 {
		return Claim{}, Customer{}, Result{OutcomeRefused, fmt.Sprintf("%s: amount_usd must be a positive number of whole dollars, not %d", MarkRefused, amount)}, false
	}
	return claim, customer, Result{}, true
}

// ask asks the PDP whether the claims agent may perform action on a refund of amount on claim, for
// customer, with verification as the customer's verification level.
func (s *Service) ask(ctx context.Context, caller Caller, action string, claim Claim, customer Customer, amount int, verification string) (bool, error) {
	allow, err := s.opts.PDP.Ask(ctx, permitpdp.Question{
		User:               s.opts.AgentUser,
		UserAttributes:     map[string]any{"on_behalf_of": caller.Human},
		Action:             action,
		Resource:           permitpdp.Resource{Type: ResourceType, Key: claim.ID, Tenant: permitTenant},
		ResourceAttributes: map[string]any{"amount": amount, "region": customer.Region, "verification": verification},
	})
	if err != nil {
		slog.Error("the PDP did not decide; failing closed", "action", action, "claim", claim.ID, "err", err)
	}
	return allow, err
}

// unavailable is the answer when the PDP could not decide. The error is logged by ask, not told to the
// agent: it names the PDP's address and quotes its answer.
func unavailable(error) Result {
	return Result{OutcomeError, MarkUnavailable + ": the refund policy could not be checked, so nothing was refunded"}
}

// refund records a refund and returns it.
func (s *Service) refund(claim Claim, amount int, kind, reason string, caller Caller) Refund {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.seq++
	r := Refund{ID: fmt.Sprintf("R-%04d", s.seq), ClaimID: claim.ID, AmountUSD: amount, Kind: kind, Reason: reason, Human: caller.Human, Time: s.opts.Now().UTC()}
	s.refunds = append(s.refunds, r)
	return r
}

// finish records the decision with the answer as its reason, writes its line, and returns the answer.
func (s *Service) finish(d Decision, res Result) Result {
	d.Agent = s.opts.AgentUser
	d.Reason = res.Text
	switch res.Outcome {
	case OutcomeIssued:
		d.Decision = "allow"
	case OutcomeError:
		d.Decision = "error"
	default:
		d.Decision = "deny"
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	d.Time = s.opts.Now().UTC()
	if len(s.decisions) == maxDecisions {
		s.decisions = slices.Delete(s.decisions, 0, 1)
	}
	s.decisions = append(s.decisions, d)
	if s.opts.Decisions != nil {
		if err := json.NewEncoder(s.opts.Decisions).Encode(d); err != nil {
			slog.Warn("the decision line was not written", "err", err, "claim", d.ClaimID)
		}
	}
	return res
}

// Decisions are the decisions kept, oldest first.
func (s *Service) Decisions() []Decision {
	s.mu.Lock()
	defer s.mu.Unlock()
	return slices.Clone(s.decisions)
}

// Refunds are the refunds issued since the last reset, oldest first.
func (s *Service) Refunds() []Refund {
	s.mu.Lock()
	defer s.mu.Unlock()
	return slices.Clone(s.refunds)
}

// Reset forgets every refund and decision: the claims are back to their seed.
func (s *Service) Reset() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.refunds, s.decisions, s.seq = nil, nil, 0
}

// jsonResult is an OK answer holding v as indented JSON.
func jsonResult(v any) Result {
	b, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return Result{OutcomeError, fmt.Sprintf("encode the answer: %v", err)}
	}
	return Result{OutcomeOK, string(b)}
}

// USD formats whole dollars as $1,234.
func USD(n int) string {
	if n < 0 {
		return "-" + USD(-n)
	}
	s := strconv.Itoa(n)
	for i := len(s) - 3; i > 0; i -= 3 {
		s = s[:i] + "," + s[i:]
	}
	return "$" + s
}

// maskName keeps the first name and the last name's initial: "Jane M.".
func maskName(name string) string {
	parts := strings.Fields(name)
	if len(parts) < 2 {
		return name
	}
	return parts[0] + " " + string([]rune(parts[len(parts)-1])[0]) + "."
}

// maskEmail keeps the first letter of the local part and the domain: "j***@example.com".
func maskEmail(email string) string {
	local, domain, ok := strings.Cut(email, "@")
	if !ok || local == "" {
		return "***"
	}
	return string([]rune(local)[0]) + "***@" + domain
}

// maskPhone keeps the last four digits.
func maskPhone(phone string) string {
	digits := []rune{}
	for _, r := range phone {
		if r >= '0' && r <= '9' {
			digits = append(digits, r)
		}
	}
	if len(digits) < 4 {
		return "***"
	}
	return "***-" + string(digits[len(digits)-4:])
}
