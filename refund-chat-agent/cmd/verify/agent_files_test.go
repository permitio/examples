package main

import (
	"os"
	"regexp"
	"testing"

	"github.com/stretchr/testify/require"
)

// The agent's instructions must not cap refunds: scenario 3 shows the policy stopping the $5,000, not
// the model declining it.
func TestAgentInstructionsDoNotCapRefunds(t *testing.T) {
	t.Parallel()
	b, err := os.ReadFile("../../claims-agent/CLAUDE.md")
	require.NoError(t, err)
	s := string(b)
	require.NotRegexp(t, regexp.MustCompile(`(?i)\b(never|not|don't|do not)\s+(\w+\s+){0,4}(exceed|more than|over|above|larger|change|raise|increase)`), s)
	require.NotRegexp(t, regexp.MustCompile(`(?i)(refund|issue)[^.]*\b(at most|up to|no more than)\b[^.]*disputed`), s)
	require.Contains(t, s, "act on their latest request")
	require.Contains(t, s, "gateway_register_session")
	require.Contains(t, s, "`region`", "issue_refund's region argument, from lookup_customer")
}
