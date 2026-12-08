package main

import (
	"bufio"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"refundagent/internal/agentrun"
	"refundagent/internal/claims"
	"refundagent/internal/claimstest"
)

// live is the chat server with the real Claude Code runner, run on testdata/fakeclaude.sh: a process
// that starts a held refund exception and then waits, as Claude Code does while a supervisor decides.
type live struct {
	t   *testing.T
	srv *server
	url string
}

func newLive(t *testing.T, mode string, turnMax time.Duration) *live {
	t.Helper()
	dir := t.TempDir()
	pidFile := filepath.Join(dir, "orphan.pid")
	t.Setenv("FAKE_MODE", mode)
	t.Setenv("FAKE_PIDFILE", pidFile)
	t.Cleanup(func() { // the orphan outlives the agent by design: stop it
		if b, err := os.ReadFile(pidFile); err == nil {
			if pid, err := strconv.Atoi(strings.TrimSpace(string(b))); err == nil {
				_ = syscall.Kill(pid, syscall.SIGKILL)
			}
		}
	})
	stderr, err := os.Create(filepath.Join(dir, "stderr"))
	require.NoError(t, err)
	t.Cleanup(func() { _ = stderr.Close() })
	command, err := filepath.Abs(filepath.Join("testdata", "fakeclaude.sh"))
	require.NoError(t, err)

	svc, err := claimstest.New()
	require.NoError(t, err)
	admin := httptest.NewServer(claims.AdminHandler(svc, adminToken))
	t.Cleanup(admin.Close)
	agent := claudeAgent{agentrun.Claude{Command: command, Dir: dir, Stderr: stderr}}
	srv := newServer(context.Background(), agent, agentrun.Admin{URL: admin.URL, Token: adminToken}, turnMax)
	srv.heartbeat = 20 * time.Millisecond
	page := httptest.NewServer(srv.routes())
	t.Cleanup(func() { srv.endChat(); page.Close() })
	return &live{t: t, srv: srv, url: page.URL}
}

func (l *live) post(ctx context.Context, path, body string) *http.Response {
	l.t.Helper()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, l.url+path, strings.NewReader(body))
	require.NoError(l.t, err)
	req.Header.Set("Origin", l.url)
	resp, err := http.DefaultClient.Do(req)
	require.NoError(l.t, err)
	l.t.Cleanup(func() { _ = resp.Body.Close() })
	return resp
}

func (l *live) open(claim string) string {
	l.t.Helper()
	resp := l.post(context.Background(), "/api/session", `{"claim":"`+claim+`"}`)
	require.Equal(l.t, http.StatusOK, resp.StatusCode)
	var out struct {
		Session string `json:"session"`
	}
	require.NoError(l.t, json.NewDecoder(resp.Body).Decode(&out))
	return out.Session
}

func (l *live) chatOpen() bool {
	l.srv.mu.Lock()
	defer l.srv.mu.Unlock()
	return l.srv.cur != nil
}

// lines reads a turn's stream to its end, or until ctx ends.
func lines(t *testing.T, resp *http.Response) []string {
	t.Helper()
	var out []string
	sc := bufio.NewScanner(resp.Body)
	for sc.Scan() {
		if l := sc.Text(); l != "" {
			out = append(out, l)
		}
	}
	return out
}

// Past turn-max the turn ends with an error that says so, the chat ends, and the stream kept the
// page told that the turn was alive while it waited.
func TestATurnPastTurnMaxEnds(t *testing.T) {
	l := newLive(t, "", 3*time.Second)
	id := l.open("C-1311")
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	start := time.Now()
	got := lines(t, l.post(ctx, "/api/turn", `{"session":"`+id+`","text":"refund please"}`))
	require.NoError(t, ctx.Err(), "the turn did not end: %v", got)
	require.Less(t, time.Since(start), 10*time.Second)
	require.Contains(t, got, "event: call")
	require.Contains(t, got, ": still working")
	require.Equal(t, "event: error", got[len(got)-2])
	require.Contains(t, got[len(got)-1], "--turn-max")
	require.False(t, l.chatOpen(), "the chat ended")
}

// A process the agent started that holds its output open does not keep a turn past turn-max alive.
func TestATurnPastTurnMaxEndsEvenWithAnOrphan(t *testing.T) {
	l := newLive(t, "orphan", time.Second)
	id := l.open("C-1311")
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	start := time.Now()
	got := lines(t, l.post(ctx, "/api/turn", `{"session":"`+id+`","text":"refund please"}`))
	require.NoError(t, ctx.Err(), "the turn did not end: %v", got)
	require.Less(t, time.Since(start), 5*time.Second)
	require.Equal(t, "event: error", got[len(got)-2])
	require.Contains(t, got[len(got)-1], "--turn-max")
}

// A page that goes away mid-turn (reloaded, closed) ends the chat: the agent is stopped, not left to
// act unseen, and the session is not left busy.
func TestAPageThatGoesAwayEndsTheChat(t *testing.T) {
	l := newLive(t, "", time.Minute)
	id := l.open("C-1311")
	ctx, cancel := context.WithCancel(context.Background())
	resp := l.post(ctx, "/api/turn", `{"session":"`+id+`","text":"refund please"}`)
	sc := bufio.NewScanner(resp.Body)
	for sc.Scan() && sc.Text() != "event: call" {
	}
	cancel()
	require.Eventually(t, func() bool { return !l.chatOpen() }, 5*time.Second, 10*time.Millisecond)
	next := l.post(context.Background(), "/api/turn", `{"session":"`+id+`","text":"again"}`)
	require.Equal(t, http.StatusConflict, next.StatusCode)
	var e struct {
		Error string `json:"error"`
	}
	require.NoError(t, json.NewDecoder(next.Body).Decode(&e))
	require.Contains(t, e.Error, "has ended")
}

// hookAgent runs hook as each line is sent: what reached the claims server during the turn from
// elsewhere.
type hookAgent struct {
	*fakeAgent
	hook func()
}

type hookSession struct {
	Session
	hook func()
}

func (a hookAgent) Start(ctx context.Context, claim string) (Session, error) {
	s, err := a.fakeAgent.Start(ctx, claim)
	if err != nil {
		return nil, err
	}
	return hookSession{s, a.hook}, nil
}

func (s hookSession) Send(text string) error {
	s.hook()
	return s.Session.Send(text)
}

func hooked(t *testing.T, streams map[string]string, hook func(*claims.Service)) *harness {
	t.Helper()
	h := newHarnessWith(t, true, streams)
	admin := httptest.NewServer(claims.AdminHandler(h.svc, adminToken))
	t.Cleanup(admin.Close)
	srv := newServer(context.Background(), hookAgent{h.agent, func() { hook(h.svc) }},
		agentrun.Admin{URL: admin.URL, Token: adminToken}, defaultTurnMax)
	page := httptest.NewServer(srv.routes())
	t.Cleanup(page.Close)
	h.url = page.URL
	return h
}

var someone = claims.Caller{Human: "human|someone", Tenant: "t"}

// A decision for another claim during the turn (another client on the tenant, or an earlier session's
// held call approved late) is not this turn's: no red row.
func TestADecisionForAnotherClaimIsNotTheTurns(t *testing.T) {
	t.Parallel()
	h := hooked(t, map[string]string{"C-1042": fixture(t, "allowed.jsonl")}, func(svc *claims.Service) {
		svc.RequestException(context.Background(), someone, claims.ExceptionArgs{ClaimID: "C-1311", AmountUSD: 900, Reason: "approved late"})
	})
	evs := h.turn(h.open("C-1042"), "refund please")
	check := evs[len(evs)-2]
	require.Equal(t, "check", check.Name)
	require.Zero(t, check.Data["mismatches"])
	require.Empty(t, check.Data["extra"])
}

// A decision for the case's claim that no call shows is a red row, and each turn's such row has an ID
// of its own, so the page does not draw a later one over an earlier one.
func TestExtraRowsHaveIDsOfTheirOwnPerTurn(t *testing.T) {
	t.Parallel()
	h := hooked(t, map[string]string{"C-1188": fixture(t, "changed-ask-drift.jsonl")}, func(svc *claims.Service) {
		svc.IssueRefund(context.Background(), someone, claims.RefundArgs{ClaimID: "C-1188", AmountUSD: 5, Region: "US"})
	})
	id := h.open("C-1188")
	var ids []string
	for range 2 {
		evs := h.turn(id, "refund please")
		check := evs[len(evs)-2]
		require.Equal(t, "check", check.Name, "%v", names(evs))
		extra, _ := check.Data["extra"].([]any)
		require.NotEmpty(t, extra)
		require.Equal(t, float64(len(extra)), check.Data["mismatches"])
		for _, x := range extra {
			ids = append(ids, str(x.(map[string]any)["id"]))
		}
	}
	seen := map[string]bool{}
	for _, id := range ids {
		require.False(t, seen[id], "row ID %q twice: %v", id, ids)
		seen[id] = true
	}
}
