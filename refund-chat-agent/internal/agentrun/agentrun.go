// Package agentrun runs the example's claims agent and reaches the claims server's admin
// listener: what cmd/verify and the chat server (cmd/chat) share.
//
// Claude runs Claude Code headless in the claims agent's folder, one process per session, messages
// in and stream-json out (read with scenario.Reader). Admin resets the claims server and reads its
// refunds and decision log, with the admin token, which goes only to this machine over plain http.
package agentrun

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"strings"
	"time"

	"refundagent/internal/claims"
	"refundagent/internal/loopback"
	"refundagent/internal/scenario"
)

// toolTimeout is Claude Code's MCP_TOOL_TIMEOUT, in milliseconds: it covers a supervisor's approval
// (the gateway holds the call up to 5 minutes).
const toolTimeout = "360000"

// closeGrace is how long Close waits for Claude Code to exit after its stdin is closed.
const closeGrace = 30 * time.Second

// AdminURL is where the claims server serves its admin listener unless it is told otherwise.
const AdminURL = "http://127.0.0.1:8081"

// waitDelay is how long Wait waits for Claude Code's pipes to close once it has exited.
const waitDelay = 5 * time.Second

// Claude runs Claude Code headless in the claims agent's folder.
type Claude struct {
	Command string    // the Claude Code command
	Dir     string    // the claims agent's folder (.mcp.json, CLAUDE.md)
	Stderr  io.Writer // Claude Code's stderr; nil is os.Stderr
}

// Cmd is the Claude Code process: stream-json both ways, the claims server's tools only, and an
// environment without the example's secrets.
//
// The agent reads what a customer types, and .env is one folder up, so it gets no built-in tool
// (--tools "") and none of your own settings: no allow rules, hooks or permission mode
// (--setting-sources project, which still loads the folder's CLAUDE.md).
func (c Claude) Cmd(ctx context.Context) *exec.Cmd {
	cmd := exec.CommandContext(ctx, c.Command, "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
		"--strict-mcp-config", "--mcp-config", ".mcp.json", "--tools", "", "--setting-sources", "project", "--allowedTools", "mcp__claims")
	cmd.Dir = c.Dir
	for _, kv := range os.Environ() {
		k, _, _ := strings.Cut(kv, "=")
		if withheld(k) {
			continue
		}
		cmd.Env = append(cmd.Env, kv)
	}
	cmd.Env = append(cmd.Env, "MCP_TOOL_TIMEOUT="+toolTimeout)
	// Once the process is gone, its output pipes are closed after this long even if a process it
	// started still holds them, so Wait (and Close) cannot hang on an orphan.
	cmd.WaitDelay = waitDelay
	return cmd
}

// withheld says whether Claude Code must not get the variable k: Permit's key and settings, and the
// MCP_TOOL_TIMEOUT that Cmd sets itself.
func withheld(k string) bool {
	return k == "MCP_TOOL_TIMEOUT" || strings.HasPrefix(k, "PERMIT_") || strings.HasPrefix(k, "PDP_")
}

// Start starts a Claude Code session. Cancelling ctx kills the process.
func (c Claude) Start(ctx context.Context) (*Session, error) {
	cmd := c.Cmd(ctx)
	cmd.Stderr = c.Stderr
	if cmd.Stderr == nil {
		cmd.Stderr = os.Stderr
	}
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, fmt.Errorf("claude stdin: %w", err)
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, fmt.Errorf("claude stdout: %w", err)
	}
	if err := cmd.Start(); err != nil {
		return nil, fmt.Errorf("start %s: %w", c.Command, err)
	}
	return &Session{cmd: cmd, stdin: stdin, r: scenario.NewReader(stdout, time.Now)}, nil
}

// Session is one Claude Code session: messages in, stream-json out.
type Session struct {
	cmd   *exec.Cmd
	stdin io.WriteCloser
	r     *scenario.Reader
}

// Send hands the agent a message: one turn.
func (s *Session) Send(text string) error {
	line, err := json.Marshal(map[string]any{"type": "user", "message": map[string]any{"role": "user", "content": text}})
	if err != nil {
		return err
	}
	_, err = s.stdin.Write(append(line, '\n'))
	return err
}

// Reader reads the session's turns.
func (s *Session) Reader() *scenario.Reader { return s.r }

// Close ends the session: stdin closed, then up to 30 s for Claude Code to exit before it is killed.
func (s *Session) Close() error {
	_ = s.stdin.Close()
	done := make(chan error, 1)
	go func() { done <- s.cmd.Wait() }()
	select {
	case err := <-done:
		return err
	case <-time.After(closeGrace):
		_ = s.cmd.Process.Kill()
		return <-done
	}
}

// Admin is the claims server's admin listener: reset, the refunds issued and the decision log.
type Admin struct{ URL, Token string }

// Reset forgets every refund and decision on the claims server.
func (a Admin) Reset(ctx context.Context) error {
	return a.do(ctx, http.MethodPost, claims.ResetPath, nil)
}

// Refunds are the refunds the claims server issued since its last reset.
func (a Admin) Refunds(ctx context.Context) ([]claims.Refund, error) {
	var log struct {
		Refunds []claims.Refund `json:"refunds"`
	}
	if err := a.do(ctx, http.MethodGet, claims.DecisionsPath, &log); err != nil {
		return nil, err
	}
	return log.Refunds, nil
}

// Decisions are the claims server's refund decisions since its last reset, oldest first.
func (a Admin) Decisions(ctx context.Context) ([]claims.Decision, error) {
	var log struct {
		Decisions []claims.Decision `json:"decisions"`
	}
	if err := a.do(ctx, http.MethodGet, claims.DecisionsPath, &log); err != nil {
		return nil, err
	}
	return log.Decisions, nil
}

func (a Admin) do(ctx context.Context, method, path string, out any) error {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, method, strings.TrimRight(a.URL, "/")+path, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+a.Token)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return err
	}
	defer func() { _ = resp.Body.Close() }()
	b, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("HTTP %d: %.200s", resp.StatusCode, strings.TrimSpace(string(b)))
	}
	if out != nil {
		if err := json.Unmarshal(b, out); err != nil {
			return fmt.Errorf("read %s: %w", path, err)
		}
	}
	return nil
}

// CheckAdminURL refuses an admin URL the admin token should not travel to: plain http to anything
// but this machine.
func CheckAdminURL(raw string) error {
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" {
		return fmt.Errorf("--claims-admin: %q is not a URL", raw)
	}
	switch {
	case u.Scheme == "https":
		return nil
	case u.Scheme == "http" && loopback.Host(u.Hostname()):
		return nil
	}
	return fmt.Errorf("--claims-admin: %q must be http to 127.0.0.1 or localhost (or https): the admin token travels with every call", raw)
}

// ReadToken reads the claims server's admin token from path (make setup makes it).
func ReadToken(path string) (string, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return "", fmt.Errorf("read the claims server's admin token: %w; run make setup first, which makes it", err)
	}
	return strings.TrimSpace(string(b)), nil
}
