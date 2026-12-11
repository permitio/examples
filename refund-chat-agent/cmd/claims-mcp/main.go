// Command claims-mcp runs the example's claims MCP server (internal/claims): made-up customers and
// claims, in memory.
//
// It serves the MCP server at /mcp on --addr, where your tunnel reaches it, and refuses every tool
// call without a valid X-Gateway-Auth token (listing the tools needs none), signed by Permit's MCP gateway for the host AGENT_SECURITY_HOST
// and the upstream URL PUBLIC_URL/mcp. Each refund tool asks the Permit PDP at PDP_URL about the user
// claims-agent. Each decision is a JSON line on stdout; logs go to stderr. The decision log and the
// reset are served on --admin-addr, to this machine only, with the token in .admin-token.
//
// usage: claims-mcp [--addr 127.0.0.1:8080] [--admin-addr 127.0.0.1:8081]
//
// It reads .env and .admin-token in the working directory.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"refundagent/internal/agentrun"
	"refundagent/internal/claims"
	"refundagent/internal/gatewayjwt"
	"refundagent/internal/loopback"
	"refundagent/internal/permitpdp"
	"refundagent/internal/policy"
	"refundagent/internal/settings"
)

const (
	shutdownGrace = 5 * time.Second
	readyTimeout  = 2 * time.Second
)

func main() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stderr, nil)))
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	code := runMain(ctx, os.Args[1:], os.Stdout, os.Stderr)
	stop()
	os.Exit(code)
}

func runMain(ctx context.Context, args []string, stdout, stderr io.Writer) int {
	s, err := settings.Load()
	if err != nil {
		fmt.Fprintln(stderr, "claims-mcp:", err)
		return 2
	}
	token, err := agentrun.ReadToken(settings.TokenFile)
	if err != nil {
		fmt.Fprintln(stderr, "claims-mcp:", err)
		return 2
	}
	return run(ctx, args, s, token, stdout, stderr, func(public, admin net.Addr) {
		slog.Info(claims.Name+" listening", "addr", public.String(), "admin_addr", admin.String(), "host", s.Host,
			"upstream", s.Upstream(), "pdp", s.PDPURL)
	})
}

// errUsage means the command line was wrong; the reason is already on stderr.
var errUsage = errors.New("usage")

// config is what the command line, .env and the token file give the command.
type config struct {
	settings.Settings
	addr       string
	adminAddr  string
	adminToken string // a secret
}

func parse(args []string, s settings.Settings, token string, stderr io.Writer) (config, error) {
	fs := flag.NewFlagSet("claims-mcp", flag.ContinueOnError)
	fs.SetOutput(stderr)
	cfg := config{Settings: s, adminToken: token}
	fs.StringVar(&cfg.addr, "addr", "127.0.0.1:8080", "the address of the MCP server, which your tunnel forwards to")
	fs.StringVar(&cfg.adminAddr, "admin-addr", strings.TrimPrefix(agentrun.AdminURL, "http://"), "the address of the decision log and the reset: this machine only")
	if err := fs.Parse(args); err != nil {
		return config{}, errUsage
	}
	if fs.NArg() > 0 {
		fmt.Fprintf(stderr, "claims-mcp: unexpected argument %q\n", fs.Arg(0))
		return config{}, errUsage
	}
	for _, f := range []struct{ name, addr string }{{"--addr", cfg.addr}, {"--admin-addr", cfg.adminAddr}} {
		if host, _, err := net.SplitHostPort(f.addr); err != nil || !loopback.Host(host) {
			fmt.Fprintf(stderr, "claims-mcp: %s %q must be a loopback address and port, such as 127.0.0.1:8080: only this machine, and the tunnel on it, may reach it\n", f.name, f.addr)
			return config{}, errUsage
		}
	}
	if len(cfg.adminToken) < claims.MinAdminToken {
		fmt.Fprintf(stderr, "claims-mcp: %s must hold at least %d characters: delete it and run make setup\n", settings.TokenFile, claims.MinAdminToken)
		return config{}, errUsage
	}
	return cfg, nil
}

// run is the command. It tells listening where it listens, once it does. It returns the exit code: 0 once ctx ends, 2 for a command line it cannot use,
// and 1 for any other failure, with the reason on stderr.
func run(ctx context.Context, args []string, s settings.Settings, token string, stdout, stderr io.Writer, listening func(public, admin net.Addr)) int {
	cfg, err := parse(args, s, token, stderr)
	if err != nil {
		return 2
	}
	public, admin, err := handlers(cfg, stdout)
	if err != nil {
		fmt.Fprintln(stderr, "claims-mcp:", err)
		return 1
	}
	ln, err := net.Listen("tcp", cfg.addr)
	if err != nil {
		fmt.Fprintln(stderr, "claims-mcp: listen:", err)
		return 1
	}
	adminLn, err := net.Listen("tcp", cfg.adminAddr)
	if err != nil {
		_ = ln.Close()
		fmt.Fprintln(stderr, "claims-mcp: listen (admin):", err)
		return 1
	}
	listening(ln.Addr(), adminLn.Addr())
	// When one listener fails, the other shuts down too.
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	errc := make(chan error, 2)
	for _, s := range []struct {
		ln net.Listener
		h  http.Handler
	}{{ln, public}, {adminLn, admin}} {
		go func() {
			err := serve(ctx, s.ln, s.h)
			cancel()
			errc <- err
		}()
	}
	err = errors.Join(<-errc, <-errc)
	if err != nil {
		fmt.Fprintln(stderr, "claims-mcp:", err)
		return 1
	}
	return 0
}

// handlers are the public handler and the admin handler, the decision lines on stdout.
func handlers(cfg config, stdout io.Writer) (http.Handler, http.Handler, error) {
	verifier, err := gatewayjwt.New(gatewayjwt.Options{JWKSURL: cfg.JWKSURL(), Tenant: cfg.Host, Audiences: []string{cfg.Upstream()}})
	if err != nil {
		return nil, nil, err
	}
	pdp := &permitpdp.Client{URL: cfg.PDPURL, Key: cfg.APIKey}
	svc, err := claims.New(claims.DefaultSeed(), claims.Options{PDP: pdp, AgentUser: policy.AgentUser, Decisions: stdout})
	if err != nil {
		return nil, nil, err
	}
	return claims.Handler(svc, verifier, pdpReady(pdp.URL)), claims.AdminHandler(svc, cfg.adminToken), nil
}

// pdpReady reports whether the PDP at base answers its health check: GET /healthy, 200 once its policy
// and data are loaded.
func pdpReady(base string) func(*http.Request) error {
	client := &http.Client{Timeout: readyTimeout}
	return func(r *http.Request) error {
		req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, base+"/healthy", nil)
		if err != nil {
			return fmt.Errorf("the Permit PDP at %s: %w", base, err)
		}
		resp, err := client.Do(req)
		if err != nil {
			return fmt.Errorf("the Permit PDP at %s: %w", base, err)
		}
		_ = resp.Body.Close() // nothing of the body is read
		if resp.StatusCode != http.StatusOK {
			return fmt.Errorf("the Permit PDP at %s is not ready: HTTP %d", base, resp.StatusCode)
		}
		return nil
	}
}

// serve serves h on ln until ctx ends, then shuts down, giving requests in flight shutdownGrace.
func serve(ctx context.Context, ln net.Listener, h http.Handler) error {
	srv := &http.Server{
		Handler:           h,
		ReadHeaderTimeout: 10 * time.Second,
		BaseContext:       func(net.Listener) context.Context { return ctx },
	}
	errc := make(chan error, 1)
	go func() { errc <- srv.Serve(ln) }()
	select {
	case err := <-errc:
		return err
	case <-ctx.Done():
	}
	shutdownCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), shutdownGrace)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		return errors.Join(fmt.Errorf("shut down %s: %w", ln.Addr(), err), srv.Close())
	}
	return nil
}
