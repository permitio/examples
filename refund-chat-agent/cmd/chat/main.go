// Command chat serves the example's customer chat page on this machine: you play the customer.
// Picking a case card does the front door's hand-off: it opens a claims-agent session (Claude Code in
// claims-agent/, headless, as cmd/verify runs it), and the customer's first line goes to the agent
// inside the case brief cmd/verify uses. Each later line is a turn on the same session. The
// agent's tool calls stream back to the page as server-sent events, each as a row of the live
// decision panel (internal/panel): who decided it and why. After each turn the rows are held against
// the claims server's decision log, and a row it disagrees with is marked. Reset clears the claims
// server (its refunds and decision log) between runs.
//
// It listens on 127.0.0.1 only, answers only requests addressed to this machine, and refuses a POST
// whose Origin is not the page's own; it sends no CORS headers. The claims server's admin token stays
// here: the page never sees it.
//
// usage: chat [--addr 127.0.0.1:8090] [--agent-dir claims-agent] [--claude claude] [--turn-max 8m]
//
//	[--claims-admin http://127.0.0.1:8081] [--token-file .admin-token]
//	[--approvals-url https://app.agent.security/approvals]
//
// It exits 0 after Ctrl-C, 2 on a usage or setup error.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"os"
	"os/signal"
	"syscall"
	"time"

	"refundagent/internal/agentrun"
	"refundagent/internal/loopback"
	"refundagent/internal/settings"
)

const (
	// defaultTurnMax is how long one turn may take: a supervisor's approval can hold a call 5 minutes.
	defaultTurnMax = 8 * time.Minute
	shutdownGrace  = 5 * time.Second
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	code := run(ctx, os.Args[1:], os.Stderr, func(c config) Agent {
		return claudeAgent{agentrun.Claude{Command: c.claude, Dir: c.agentDir}}
	})
	stop()
	os.Exit(code)
}

type config struct {
	addr         string
	agentDir     string
	claude       string
	turnMax      time.Duration
	claimsURL    string
	tokenFile    string
	adminToken   string
	approvalsURL string
}

func run(ctx context.Context, args []string, out io.Writer, newAgent func(config) Agent) int {
	cfg, err := parse(args, out)
	if err != nil {
		if !errors.Is(err, errReported) {
			_, _ = fmt.Fprintf(out, "chat: %v\n", err)
		}
		return 2
	}
	l, err := listen(cfg.addr)
	if err != nil {
		_, _ = fmt.Fprintf(out, "chat: %v\n", err)
		return 2
	}
	admin := agentrun.Admin{URL: cfg.claimsURL, Token: cfg.adminToken}
	if _, err := admin.Refunds(ctx); err != nil {
		_ = l.Close()
		_, _ = fmt.Fprintf(out, "chat: the claims server's admin listener at %s: %v. Run make start first, and leave it running\n", cfg.claimsURL, err)
		return 2
	}
	srv := newServer(ctx, newAgent(cfg), admin, cfg.turnMax)
	srv.approvalsURL = cfg.approvalsURL
	hs := &http.Server{Handler: srv.routes(), ReadHeaderTimeout: 10 * time.Second}
	served := make(chan error, 1)
	go func() { served <- hs.Serve(l) }()
	_, _ = fmt.Fprintf(out, "chat: the customer's chat page is at http://%s/ (Ctrl-C stops it)\n", l.Addr())
	select {
	case err := <-served:
		srv.endChat()
		_, _ = fmt.Fprintf(out, "chat: %v\n", err)
		return 2
	case <-ctx.Done():
	}
	srv.endChat()
	sctx, cancel := context.WithTimeout(context.Background(), shutdownGrace)
	defer cancel()
	if err := hs.Shutdown(sctx); err != nil {
		_ = hs.Close()
	}
	return 0
}

// errReported is a command line error the flag package has already printed.
var errReported = errors.New("bad command line")

func parse(args []string, out io.Writer) (config, error) {
	fs := flag.NewFlagSet("chat", flag.ContinueOnError)
	fs.SetOutput(out)
	var cfg config
	fs.StringVar(&cfg.addr, "addr", "127.0.0.1:8090", "where the chat page listens: this machine only")
	fs.StringVar(&cfg.agentDir, "agent-dir", settings.AgentDir, "the claims agent's folder (.mcp.json, CLAUDE.md)")
	fs.StringVar(&cfg.claude, "claude", "claude", "the Claude Code command")
	fs.DurationVar(&cfg.turnMax, "turn-max", defaultTurnMax, "the most one turn may take, a supervisor's approval included")
	fs.StringVar(&cfg.claimsURL, "claims-admin", agentrun.AdminURL, "the claims server's admin listener (make start)")
	fs.StringVar(&cfg.tokenFile, "token-file", settings.TokenFile, "the claims server's admin token")
	fs.StringVar(&cfg.approvalsURL, "approvals-url", defaultApprovalsURL, "agent.security's Approvals page, linked from the supervisor hand-off card")
	if err := fs.Parse(args); err != nil {
		return cfg, errReported // the flag package printed it, with the usage
	}
	if fs.NArg() > 0 {
		return cfg, fmt.Errorf("unexpected argument %q", fs.Arg(0))
	}
	if cfg.turnMax <= 0 {
		return cfg, errors.New("--turn-max must be positive")
	}
	if err := checkApprovalsURL(cfg.approvalsURL); err != nil {
		return cfg, err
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

// listen listens on addr, which must name this machine: a loopback address or localhost. A page
// anyone on the network could reach would let them start agent runs.
func listen(addr string) (net.Listener, error) {
	host, _, err := net.SplitHostPort(addr)
	if err != nil {
		return nil, fmt.Errorf("--addr %q: %w", addr, err)
	}
	if !loopback.Host(host) {
		return nil, fmt.Errorf("--addr %q: the chat server listens on this machine only (127.0.0.1, [::1] or localhost)", addr)
	}
	l, err := net.Listen("tcp", addr)
	if err != nil {
		return nil, fmt.Errorf("--addr %q: %w", addr, err)
	}
	if ap, err := netip.ParseAddrPort(l.Addr().String()); err != nil || !ap.Addr().IsLoopback() {
		_ = l.Close()
		return nil, fmt.Errorf("--addr %q: listening on %s, which is not this machine only", addr, l.Addr())
	}
	return l, nil
}
