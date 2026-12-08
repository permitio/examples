// Command setup prepares the example, and can run again: it writes the refund policy to the Permit
// environment whose API key is in .env (internal/policy), makes the claims server's admin token and the
// claims agent's .mcp.json, then waits until the local PDP decides as the policy says.
//
// It sets up nothing on agent.security: the README lists those steps.
//
// usage: setup (in the example's folder, after make pdp)
package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/signal"
	"syscall"
	"time"

	"refundagent/internal/permitpdp"
	"refundagent/internal/policy"
	"refundagent/internal/settings"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	err := run(ctx, os.Stdout)
	stop()
	if err != nil {
		fmt.Fprintln(os.Stderr, "setup:", err)
		os.Exit(1)
	}
}

func run(ctx context.Context, out io.Writer) error {
	s, err := settings.Load()
	if err != nil {
		return err
	}
	return setup(ctx, s, ".", out, 2*time.Minute, 2*time.Second)
}

// setup leaves its files in dir, and waits at most wait for the PDP, asking it every interval.
func setup(ctx context.Context, s settings.Settings, dir string, out io.Writer, wait, interval time.Duration) error {
	changes, err := policy.API{URL: s.APIURL, Key: s.APIKey}.Apply(ctx, out)
	if err != nil {
		return err
	}
	fmt.Fprintf(out, "The refund policy is in Permit (%d changes).\n", changes)
	if err := settings.WriteToken(dir); err != nil {
		return fmt.Errorf("make the claims server's admin token: %w", err)
	}
	if err := s.WriteAgentConfig(dir); err != nil {
		return fmt.Errorf("write the claims agent's .mcp.json: %w", err)
	}
	fmt.Fprintf(out, "The claims agent calls %s\n", s.GatewayURL())
	fmt.Fprintf(out, "Waiting for the PDP at %s to load the policy...\n", s.PDPURL)
	pdp := &permitpdp.Client{URL: s.PDPURL, Key: s.APIKey}
	if err := waitFor(ctx, pdp, wait, interval); err != nil {
		return err
	}
	fmt.Fprintf(out, "The PDP decides as the policy says (%d checks).\n", len(checks()))
	fmt.Fprintf(out, "On agent.security, the claims server's URL is %s\n", s.Upstream())
	return nil
}

// check is a question to the PDP and the answer the policy gives.
type check struct {
	user, action, region, verification string
	amount                             int
	allow                              bool
}

// checks hold each limit of the policy at its edge, allowed at the limit and denied a dollar over it, so
// a PDP that still has other numbers fails them; then what the policy must deny at any amount.
func checks() []check {
	var all []check
	for _, r := range policy.Regions {
		all = append(all,
			check{policy.AgentUser, policy.ActionIssue, r.Name, "otp", r.AgentLimit, true},
			check{policy.AgentUser, policy.ActionIssue, r.Name, "otp", r.AgentLimit + 1, false},
			check{policy.AgentUser, policy.ActionException, r.Name, "voice", r.HardCap, true},
			check{policy.AgentUser, policy.ActionException, r.Name, "voice", r.HardCap + 1, false},
			check{policy.AgentUser, policy.ActionException, r.Name, "otp", r.HardCap, false},
		)
	}
	return append(all,
		check{policy.AgentUser, policy.ActionIssue, "APAC", "voice", 40, false},
		check{policy.AgentUser, policy.ActionException, "APAC", "voice", 40, false},
		check{"a-user-without-the-role", policy.ActionIssue, "US", "otp", 40, false},
	)
}

// waitFor asks the checks until the PDP answers them all as the policy says, or wait is over.
func waitFor(ctx context.Context, pdp *permitpdp.Client, wait, interval time.Duration) error {
	deadline := time.Now().Add(wait)
	for {
		err := ask(ctx, pdp)
		if err == nil {
			return nil
		}
		// A key the PDP refuses does not become right by waiting.
		if se, ok := errors.AsType[*permitpdp.StatusError](err); ok && (se.Status == 401 || se.Status == 403) {
			return fmt.Errorf("%w; it runs with another key: run make pdp again", err)
		}
		if time.Now().After(deadline) {
			return fmt.Errorf("after %s: %w; is the PDP running (make pdp), with the key in .env?", wait, err)
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(interval):
		}
	}
}

// ask says which check the PDP does not answer as the policy does, or nil.
func ask(ctx context.Context, pdp *permitpdp.Client) error {
	for _, c := range checks() {
		got, err := pdp.Ask(ctx, permitpdp.Question{User: c.user, Action: c.action,
			Resource:           permitpdp.Resource{Type: policy.ResourceType, Key: "setup-check", Tenant: policy.Tenant},
			ResourceAttributes: map[string]any{"amount": c.amount, "region": c.region, "verification": c.verification}})
		if err != nil {
			return err
		}
		if got != c.allow {
			return fmt.Errorf("the PDP answered allow=%t to %s doing %s of $%d for a customer in the %s verified by %s, and the policy says allow=%t",
				got, c.user, c.action, c.amount, c.region, c.verification, c.allow)
		}
	}
	return nil
}
