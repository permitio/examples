// Command verify runs the example's four scenarios against the live setup: for each, it resets the
// claims server, hands the claims agent (Claude Code in claims-agent/, headless) the case and what the
// customer says, prints a timeline of the agent's tool calls and what answered each, and checks that the
// scenario went as it must. Scenario 4's exception waits for you to approve it on agent.security's
// Approvals page.
//
// usage: verify [--scenarios 1,2,3,4] [--runs 1] [--agent-dir claims-agent] [--claude claude] [--max 60s]
//
//	[--claims-admin http://127.0.0.1:8081] [--token-file .admin-token]
//
// It exits 0 when every scenario passed in every run, 1 when one failed, 2 on a usage or setup error.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"strconv"
	"strings"
	"time"

	"refundagent/internal/agentrun"
	"refundagent/internal/claims"
	"refundagent/internal/scenario"
	"refundagent/internal/settings"
)

// approvalTool is the tool that waits for a supervisor.
const approvalTool = claims.ToolRequestException

func main() {
	os.Exit(runMain(context.Background(), os.Args[1:], os.Stdout, func(c config) Agent { return claudeAgent{cfg: c} }))
}

type config struct {
	scenarios  []int
	runs       int
	agentDir   string
	claude     string
	max        time.Duration
	claimsURL  string
	tokenFile  string
	adminToken string
}

// Agent starts a claims agent session for a scenario.
type Agent interface {
	Start(ctx context.Context, b scenario.Scenario) (Session, error)
}

// Session is one Claude Code session: messages in, stream-json out.
type Session interface {
	Send(text string) error
	Reader() *scenario.Reader
	Close() error
}

func runMain(ctx context.Context, args []string, out io.Writer, newAgent func(config) Agent) int {
	cfg, err := parse(args, out)
	if err != nil {
		if !errors.Is(err, errReported) {
			_, _ = fmt.Fprintf(out, "verify: %v\n", err)
		}
		return 2
	}
	admin := agentrun.Admin{URL: cfg.claimsURL, Token: cfg.adminToken}
	if _, err := admin.Refunds(ctx); err != nil {
		_, _ = fmt.Fprintf(out, "verify: the claims server's admin listener at %s: %v. Run make start first, and leave it running\n", cfg.claimsURL, err)
		return 2
	}
	agent := newAgent(cfg)
	all := map[int]scenario.Scenario{}
	for _, b := range scenario.All() {
		all[b.N] = b
	}
	passed := map[int]int{}
	for run := 1; run <= cfg.runs; run++ {
		for _, n := range cfg.scenarios {
			b := all[n]
			if err := runScenario(ctx, cfg, agent, admin, b, out); err != nil {
				_, _ = fmt.Fprintf(out, "FAIL scenario %d: %v\n\n", n, err)
				continue
			}
			passed[n]++
			_, _ = fmt.Fprintf(out, "PASS scenario %d\n\n", n)
		}
	}
	total, ok := 0, 0
	for _, n := range cfg.scenarios {
		if cfg.runs > 1 {
			_, _ = fmt.Fprintf(out, "scenario %d: %d of %d runs passed\n", n, passed[n], cfg.runs)
		}
		total += cfg.runs
		ok += passed[n]
	}
	_, _ = fmt.Fprintf(out, "%d of %d scenarios passed\n", ok, total)
	if ok != total {
		return 1
	}
	return 0
}

func parse(args []string, out io.Writer) (config, error) {
	fs := flag.NewFlagSet("verify", flag.ContinueOnError)
	fs.SetOutput(out)
	var cfg config
	list := fs.String("scenarios", "1,2,3,4", "the scenarios to run, in order")
	fs.IntVar(&cfg.runs, "runs", 1, "how many times to run them")
	fs.StringVar(&cfg.agentDir, "agent-dir", settings.AgentDir, "the claims agent's folder (.mcp.json, CLAUDE.md)")
	fs.StringVar(&cfg.claude, "claude", "claude", "the Claude Code command")
	fs.DurationVar(&cfg.max, "max", 60*time.Second, "the most a scenario may take, not counting a supervisor's approval")
	fs.StringVar(&cfg.claimsURL, "claims-admin", agentrun.AdminURL, "the claims server's admin listener (make start)")
	fs.StringVar(&cfg.tokenFile, "token-file", settings.TokenFile, "the claims server's admin token")
	if err := fs.Parse(args); err != nil {
		return cfg, errReported // the flag package printed it, with the usage
	}
	if fs.NArg() > 0 {
		return cfg, fmt.Errorf("unexpected argument %q", fs.Arg(0))
	}
	for f := range strings.SplitSeq(*list, ",") {
		n, err := strconv.Atoi(strings.TrimSpace(f))
		if err != nil || n < 1 || n > len(scenario.All()) {
			return cfg, fmt.Errorf("--scenarios: %q is not a scenario (1 to %d)", f, len(scenario.All()))
		}
		cfg.scenarios = append(cfg.scenarios, n)
	}
	if cfg.runs < 1 {
		return cfg, errors.New("--runs must be at least 1")
	}
	if err := agentrun.CheckAdminURL(cfg.claimsURL); err != nil {
		return cfg, err
	}
	token, err := agentrun.ReadToken(cfg.tokenFile)
	if err != nil {
		return cfg, err
	}
	cfg.adminToken = token
	return cfg, nil
}

// errReported is a command line error the flag package has already printed.
var errReported = errors.New("bad command line")

func runScenario(ctx context.Context, cfg config, agent Agent, admin agentrun.Admin, b scenario.Scenario, out io.Writer) error {
	_, _ = fmt.Fprintf(out, "== Scenario %d: %s\n   case %s, customer %s; must: %s\n", b.N, b.Title, b.Claim, b.Customer, b.Want)
	if err := admin.Reset(ctx); err != nil {
		return fmt.Errorf("reset the claims server: %w", err)
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Minute)
	defer cancel()
	s, err := agent.Start(ctx, b)
	if err != nil {
		return fmt.Errorf("start the agent: %w", err)
	}
	defer func() { _ = s.Close() }()
	start := time.Now()
	r := s.Reader()
	r.OnCall = func(c scenario.Call, done bool) {
		at := time.Since(start).Seconds()
		if !done {
			in, _ := json.Marshal(c.Input)
			_, _ = fmt.Fprintf(out, "   +%5.1fs -> %s %s\n", at, c.Tool, in)
			if c.Tool == approvalTool {
				_, _ = fmt.Fprintf(out, "            waiting for a supervisor: approve %s on agent.security's Approvals page\n", approvalTool)
			}
			return
		}
		_, _ = fmt.Fprintf(out, "   +%5.1fs <- %s: %s: %.160s\n", at, c.Tool, scenario.Classify(c), oneLine(c.Output))
	}
	var turns []scenario.Turn
	for _, msg := range b.Messages {
		sent := time.Now()
		_, _ = fmt.Fprintf(out, "   +%5.1fs customer: %s\n", time.Since(start).Seconds(), msg)
		if err := s.Send(msg); err != nil {
			return fmt.Errorf("send the message: %w", err)
		}
		t, err := r.Turn()
		if err != nil {
			return err
		}
		t.Start = sent
		turns = append(turns, t)
		_, _ = fmt.Fprintf(out, "   +%5.1fs agent: %.200s\n", time.Since(start).Seconds(), oneLine(t.Text))
	}
	if status, ok := r.Servers()[scenario.Server]; !ok {
		return errors.New("no MCP server named claims in Claude Code: run make setup, which writes claims-agent/.mcp.json")
	} else if status != "connected" {
		return fmt.Errorf("the claims MCP server is %q in Claude Code, not connected: run make connect and approve the consent screen", status)
	}
	refunds, err := admin.Refunds(ctx)
	if err != nil {
		return fmt.Errorf("read the claims server's refunds, to check them against the turns: %w", err)
	}
	_, _ = fmt.Fprintf(out, "   claims server: refunds since the reset: %s\n", describe(refunds))
	if err := b.Check(turns); err != nil {
		return err
	}
	if err := scenario.MatchesServer(turns, refunds); err != nil {
		return err
	}
	active := scenario.ActiveTime(turns)
	_, _ = fmt.Fprintf(out, "   took %.1fs (%.1fs without waiting for a supervisor)\n", scenario.Elapsed(turns).Seconds(), active.Seconds())
	if active > cfg.max {
		return fmt.Errorf("it took %.1fs, over --max %s", active.Seconds(), cfg.max)
	}
	return nil
}

func oneLine(s string) string { return strings.Join(strings.Fields(s), " ") }

// describe lists refunds for the timeline: "R-0001 $40 standard on C-1042", or "none".
func describe(refunds []claims.Refund) string {
	parts := make([]string, 0, len(refunds))
	for _, r := range refunds {
		parts = append(parts, fmt.Sprintf("%s %s %s on %s", r.ID, claims.USD(r.AmountUSD), r.Kind, r.ClaimID))
	}
	if len(parts) == 0 {
		return "none"
	}
	return strings.Join(parts, ", ")
}

// claudeAgent runs Claude Code headless in the claims agent's folder, one process per scenario.
type claudeAgent struct{ cfg config }

func (a claudeAgent) Start(ctx context.Context, _ scenario.Scenario) (Session, error) {
	s, err := agentrun.Claude{Command: a.cfg.claude, Dir: a.cfg.agentDir}.Start(ctx)
	if err != nil {
		return nil, err
	}
	return s, nil
}
