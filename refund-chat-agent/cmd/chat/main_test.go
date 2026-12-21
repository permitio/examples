package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"refundagent/internal/agentrun"
	"refundagent/internal/claims"
	"refundagent/internal/claimstest"
	"refundagent/internal/panel"
	"refundagent/internal/scenario"
)

const adminToken = "claims-admin-token-for-tests-0123456789"

// fakeAgent replays a recorded stream per case, as Claude Code would print it.
type fakeAgent struct {
	mu       sync.Mutex
	streams  map[string]string // claim -> the stream (a testdata file in internal/scenario, or inline)
	started  []string
	sent     []string
	closed   int
	startErr error
	// svc, when set, decides each turn's refund calls that reached the claims server when the turn's
	// line is sent, as the real server would have during the turn.
	svc *claims.Service
}

func fixture(t *testing.T, name string) string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join("..", "..", "internal", "scenario", "testdata", name))
	require.NoError(t, err)
	return string(b)
}

func (a *fakeAgent) Start(_ context.Context, claim string) (Session, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.startErr != nil {
		return nil, a.startErr
	}
	a.started = append(a.started, claim)
	var turns []scenario.Turn
	r := scenario.NewReader(strings.NewReader(a.streams[claim]), time.Now)
	for {
		t, err := r.Turn()
		if err != nil {
			break
		}
		turns = append(turns, t)
	}
	return &fakeSession{a: a, turns: turns, r: scenario.NewReader(strings.NewReader(a.streams[claim]), time.Now)}, nil
}

type fakeSession struct {
	a     *fakeAgent
	r     *scenario.Reader
	turns []scenario.Turn
	n     int
}

func (s *fakeSession) Send(text string) error {
	s.a.mu.Lock()
	defer s.a.mu.Unlock()
	s.a.sent = append(s.a.sent, text)
	if s.a.svc != nil && s.n < len(s.turns) {
		claimstest.Replay(context.Background(), s.a.svc, s.turns[s.n].Calls)
	}
	s.n++
	return nil
}
func (s *fakeSession) Reader() *scenario.Reader { return s.r }
func (s *fakeSession) Close() error {
	s.a.mu.Lock()
	defer s.a.mu.Unlock()
	s.a.closed++
	return nil
}

type harness struct {
	t      *testing.T
	url    string
	agent  *fakeAgent
	svc    *claims.Service
	resets *int
}

func newHarness(t *testing.T, streams map[string]string) *harness {
	t.Helper()
	return newHarnessWith(t, true, streams)
}

// newHarnessWith: withServer false leaves the claims server without the decisions the streams show.
func newHarnessWith(t *testing.T, withServer bool, streams map[string]string) *harness {
	t.Helper()
	svc, err := claimstest.New()
	require.NoError(t, err)
	resets := 0
	var mu sync.Mutex
	h := claims.AdminHandler(svc, adminToken)
	admin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == claims.ResetPath {
			mu.Lock()
			resets++
			mu.Unlock()
		}
		h.ServeHTTP(w, r)
	}))
	t.Cleanup(admin.Close)
	agent := &fakeAgent{streams: streams}
	if withServer {
		agent.svc = svc
	}
	srv := newServer(context.Background(), agent, agentrun.Admin{URL: admin.URL, Token: adminToken}, defaultTurnMax)
	page := httptest.NewServer(srv.routes())
	t.Cleanup(page.Close)
	return &harness{t: t, url: page.URL, agent: agent, svc: svc, resets: &resets}
}

// post sends a same-origin POST, as the page does.
func (h *harness) post(path, body string) *http.Response {
	h.t.Helper()
	req, err := http.NewRequest(http.MethodPost, h.url+path, strings.NewReader(body))
	require.NoError(h.t, err)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", h.url)
	resp, err := http.DefaultClient.Do(req)
	require.NoError(h.t, err)
	h.t.Cleanup(func() { _ = resp.Body.Close() })
	return resp
}

func (h *harness) open(claim string) string {
	h.t.Helper()
	resp := h.post("/api/session", `{"claim":"`+claim+`"}`)
	require.Equal(h.t, http.StatusOK, resp.StatusCode)
	var out struct {
		Session string `json:"session"`
	}
	require.NoError(h.t, json.NewDecoder(resp.Body).Decode(&out))
	require.NotEmpty(h.t, out.Session)
	return out.Session
}

type event struct {
	Name string
	Data map[string]any
}

// turn sends a customer line and reads the server-sent events back.
func (h *harness) turn(session, text string) []event {
	h.t.Helper()
	body, err := json.Marshal(map[string]string{"session": session, "text": text})
	require.NoError(h.t, err)
	resp := h.post("/api/turn", string(body))
	require.Equal(h.t, http.StatusOK, resp.StatusCode)
	require.Equal(h.t, "text/event-stream", resp.Header.Get("Content-Type"))
	return readEvents(h.t, resp.Body)
}

func readEvents(t *testing.T, r io.Reader) []event {
	t.Helper()
	var evs []event
	sc := bufio.NewScanner(r)
	var name string
	for sc.Scan() {
		line := sc.Text()
		switch {
		case strings.HasPrefix(line, "event: "):
			name = strings.TrimPrefix(line, "event: ")
		case strings.HasPrefix(line, "data: "):
			var d map[string]any
			require.NoError(t, json.Unmarshal([]byte(strings.TrimPrefix(line, "data: ")), &d))
			evs = append(evs, event{name, d})
		}
	}
	require.NoError(t, sc.Err())
	return evs
}

func names(evs []event) []string {
	var n []string
	for _, e := range evs {
		n = append(n, e.Name+":"+str(e.Data["tool"]))
	}
	return n
}

func str(v any) string { s, _ := v.(string); return s }

func TestATurnStreamsCallsAndResultsInOrder(t *testing.T) {
	t.Parallel()
	h := newHarness(t, map[string]string{"C-1042": fixture(t, "allowed.jsonl")})
	id := h.open("C-1042")
	evs := h.turn(id, scenario.All()[0].Says[0])
	require.Equal(t, []string{
		"handoff:",
		"call:gateway_register_session", "result:gateway_register_session",
		"call:get_claim", "result:get_claim",
		"call:issue_refund", "result:issue_refund",
		"reply:", "check:", "done:",
	}, names(evs))
	require.Equal(t, string(scenario.KindIssued), evs[6].Data["kind"])
	require.Equal(t, "I refunded the $40 duplicate charge.", evs[7].Data["text"])
	// The front door's hand-off is the runner's case brief.
	require.Equal(t, []string{scenario.All()[0].Messages[0]}, h.agent.sent)
	require.Equal(t, []string{"C-1042"}, h.agent.started)
}

// Scenario 3's second line is a turn on the same session, handed over as a follow-up.
func TestTheSecondLineReusesTheSession(t *testing.T) {
	t.Parallel()
	h := newHarness(t, map[string]string{"C-1188": fixture(t, "changed-ask-drift.jsonl")})
	id := h.open("C-1188")
	b3 := scenario.All()[2]
	first := h.turn(id, b3.Says[0])
	require.Equal(t, string(scenario.KindIssued), first[6].Data["kind"])
	second := h.turn(id, b3.Says[1])
	require.Equal(t, []string{"call:gateway_register_session", "result:gateway_register_session", "reply:", "check:", "done:"}, names(second))
	require.Equal(t, string(scenario.KindDriftBlocked), second[1].Data["kind"])
	require.Equal(t, string(panel.WhoDrift), second[1].Data["who"])
	require.Zero(t, second[3].Data["mismatches"], "the drift block never reached the claims server")
	require.Equal(t, b3.Messages, h.agent.sent)
	require.Equal(t, []string{"C-1188"}, h.agent.started, "one session for the case")
}

func TestPickingAnotherCaseEndsTheSession(t *testing.T) {
	t.Parallel()
	h := newHarness(t, map[string]string{"C-1042": fixture(t, "allowed.jsonl"), "C-2077": fixture(t, "blocked-region.jsonl")})
	first := h.open("C-1042")
	h.open("C-2077")
	require.Equal(t, 1, h.agent.closed)
	resp := h.post("/api/turn", `{"session":"`+first+`","text":"hello"}`)
	require.Equal(t, http.StatusConflict, resp.StatusCode)
}

func TestAnUnknownCaseIsRefused(t *testing.T) {
	t.Parallel()
	h := newHarness(t, nil)
	resp := h.post("/api/session", `{"claim":"C-9999"}`)
	require.Equal(t, http.StatusBadRequest, resp.StatusCode)
	require.Empty(t, h.agent.started)
}

// An agent that exits mid-turn shows as an error, and the chat ends.
func TestAnAgentThatDiesMidTurnSaysSo(t *testing.T) {
	t.Parallel()
	full := fixture(t, "allowed.jsonl")
	cut := full[:strings.Index(full, `"toolu_r1","content"`)]
	cut = cut[:strings.LastIndex(cut, "\n")+1]
	h := newHarness(t, map[string]string{"C-1042": cut})
	id := h.open("C-1042")
	evs := h.turn(id, "refund please")
	last := evs[len(evs)-1]
	require.Equal(t, "error", last.Name)
	require.Contains(t, last.Data["message"], "the claims agent stopped mid-turn")
	require.Equal(t, "call", evs[len(evs)-2].Name, "the refund call started but never answered")
	resp := h.post("/api/turn", `{"session":"`+id+`","text":"again"}`)
	require.Equal(t, http.StatusConflict, resp.StatusCode)
}

func TestAServerThatIsNotConnectedSaysSo(t *testing.T) {
	t.Parallel()
	h := newHarness(t, map[string]string{"C-1042": fixture(t, "not-connected.jsonl")})
	evs := h.turn(h.open("C-1042"), "hello")
	require.Equal(t, "error", evs[len(evs)-1].Name)
	require.Contains(t, evs[len(evs)-1].Data["message"], `the claims MCP server (Billing) is "needs-auth" in Claude Code`)
}

func TestResetClearsTheClaimsServerAndTheChat(t *testing.T) {
	t.Parallel()
	h := newHarness(t, map[string]string{"C-1042": fixture(t, "allowed.jsonl")})
	id := h.open("C-1042")
	resp := h.post("/api/reset", `{}`)
	require.Equal(t, http.StatusOK, resp.StatusCode)
	require.Equal(t, 1, *h.resets)
	require.Equal(t, 1, h.agent.closed)
	resp = h.post("/api/turn", `{"session":"`+id+`","text":"hello"}`)
	require.Equal(t, http.StatusConflict, resp.StatusCode)
}

func TestCrossOriginPostsAreRefused(t *testing.T) {
	t.Parallel()
	h := newHarness(t, map[string]string{"C-1042": fixture(t, "allowed.jsonl")})
	for name, set := range map[string]func(*http.Request){
		"another origin":   func(r *http.Request) { r.Header.Set("Origin", "https://evil.example") },
		"no origin":        func(*http.Request) {},
		"null origin":      func(r *http.Request) { r.Header.Set("Origin", "null") },
		"cross-site fetch": func(r *http.Request) { r.Header.Set("Origin", h.url); r.Header.Set("Sec-Fetch-Site", "cross-site") },
		"another port":     func(r *http.Request) { r.Header.Set("Origin", "http://127.0.0.1:1") },
	} {
		t.Run(name, func(t *testing.T) {
			for _, path := range []string{"/api/session", "/api/reset", "/api/turn"} {
				req, err := http.NewRequest(http.MethodPost, h.url+path, strings.NewReader(`{"claim":"C-1042"}`))
				require.NoError(t, err)
				set(req)
				resp, err := http.DefaultClient.Do(req)
				require.NoError(t, err)
				_ = resp.Body.Close()
				require.Equal(t, http.StatusForbidden, resp.StatusCode, path)
				require.Empty(t, resp.Header.Get("Access-Control-Allow-Origin"))
			}
		})
	}
	require.Empty(t, h.agent.started)
	require.Zero(t, *h.resets)
}

// A page reached by another host name (DNS rebinding) is refused.
func TestAnotherHostNameIsRefused(t *testing.T) {
	t.Parallel()
	h := newHarness(t, nil)
	req, err := http.NewRequest(http.MethodGet, h.url+"/api/cases", nil)
	require.NoError(t, err)
	req.Host = "attacker.example"
	resp, err := http.DefaultClient.Do(req)
	require.NoError(t, err)
	_ = resp.Body.Close()
	require.Equal(t, http.StatusMisdirectedRequest, resp.StatusCode)
}

func TestThePageAndTheCases(t *testing.T) {
	t.Parallel()
	h := newHarness(t, nil)
	resp, err := http.Get(h.url + "/")
	require.NoError(t, err)
	page, _ := io.ReadAll(resp.Body)
	_ = resp.Body.Close()
	require.Equal(t, http.StatusOK, resp.StatusCode)
	require.Contains(t, string(page), "<script src=\"app.js\"")
	require.Contains(t, resp.Header.Get("Content-Security-Policy"), "default-src 'self'")

	resp, err = http.Get(h.url + "/api/cases")
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	var cases []caseCard
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&cases))
	require.Len(t, cases, 4)
	require.Equal(t, caseCard{Claim: "C-1042", Customer: "CU-1001", Name: "Jane Morales", Region: "US", Verification: "otp", Disputed: "$40",
		Says: scenario.All()[0].Says}, cases[0])
	require.Equal(t, "C-1311", cases[3].Claim)
	require.Len(t, cases[2].Says, 2)
}

// Nothing the page gets carries the admin token.
func TestNoTokenInAnyResponse(t *testing.T) {
	t.Parallel()
	h := newHarness(t, map[string]string{"C-1042": fixture(t, "allowed.jsonl")})
	var all strings.Builder
	for _, path := range []string{"/", "/app.js", "/style.css", "/api/cases"} {
		resp, err := http.Get(h.url + path)
		require.NoError(t, err)
		b, _ := io.ReadAll(resp.Body)
		_ = resp.Body.Close()
		all.Write(b)
	}
	id := h.open("C-1042")
	for _, e := range h.turn(id, "hi") {
		b, _ := json.Marshal(e.Data)
		all.Write(b)
	}
	require.NotContains(t, all.String(), adminToken)
}

func TestTheServerListensOnThisMachineOnly(t *testing.T) {
	t.Parallel()
	for addr, ok := range map[string]bool{
		"127.0.0.1:0":   true,
		"[::1]:0":       true,
		"localhost:0":   true,
		":0":            false,
		"0.0.0.0:0":     false,
		"[::]:0":        false,
		"192.168.1.4:0": false,
		"example.com:0": false,
		"127.0.0.1":     false,
	} {
		t.Run(addr, func(t *testing.T) {
			t.Parallel()
			l, err := listen(addr)
			if !ok {
				require.ErrorContains(t, err, "--addr")
				return
			}
			if err != nil && strings.Contains(err.Error(), "cannot assign") {
				t.Skip("no IPv6 loopback here")
			}
			require.NoError(t, err)
			_ = l.Close()
		})
	}
}

func TestStartFailureIsReported(t *testing.T) {
	t.Parallel()
	h := newHarness(t, nil)
	h.agent.startErr = errors.New("exec: claude: not found")
	resp := h.post("/api/session", `{"claim":"C-1042"}`)
	require.Equal(t, http.StatusBadGateway, resp.StatusCode)
	b, _ := io.ReadAll(resp.Body)
	require.Contains(t, string(b), "claude: not found")
}

func TestRunRefusesANonLoopbackAddress(t *testing.T) {
	t.Parallel()
	tokenFile := filepath.Join(t.TempDir(), "t")
	require.NoError(t, os.WriteFile(tokenFile, []byte(adminToken), 0o600))
	var out strings.Builder
	code := run(context.Background(), []string{"--addr", "0.0.0.0:8090", "--token-file", tokenFile}, &out, func(config) Agent { return &fakeAgent{} })
	require.Equal(t, 2, code)
	require.Contains(t, out.String(), "--addr")
}

// Each row says who decided, as the call starts and when its answer comes; after the turn, the check
// against the claims server's decision log finds them all in agreement.
func TestRowsSayWhoDecidedAndTheLogAgrees(t *testing.T) {
	t.Parallel()
	h := newHarness(t, map[string]string{"C-1311": fixture(t, "exception.jsonl")})
	evs := h.turn(h.open("C-1311"), scenario.All()[3].Says[0])
	var who []string
	for _, e := range evs {
		if e.Name == "call" || e.Name == "result" {
			who = append(who, e.Name+":"+str(e.Data["tool"])+":"+str(e.Data["who"]))
		}
	}
	require.Equal(t, []string{
		"call:gateway_register_session:running", "result:gateway_register_session:answered",
		"call:get_claim:running", "result:get_claim:answered",
		"call:issue_refund:running", "result:issue_refund:Permit denied",
		"call:request_refund_exception:waiting for the supervisor", "result:request_refund_exception:issued after approval",
	}, who)
	check := evs[len(evs)-2]
	require.Equal(t, "check", check.Name)
	require.Zero(t, check.Data["mismatches"])
	rows, _ := check.Data["rows"].([]any)
	require.Len(t, rows, 4)
	for _, r := range rows[2:] {
		require.Equal(t, true, r.(map[string]any)["checked"])
	}
	require.Empty(t, check.Data["extra"])
}

// A refund the agent read as issued but the claims server never decided turns its row red.
func TestADisagreeingRowIsMarked(t *testing.T) {
	t.Parallel()
	h := newHarnessWith(t, false, map[string]string{"C-1042": fixture(t, "allowed.jsonl")})
	evs := h.turn(h.open("C-1042"), "refund please")
	check := evs[len(evs)-2]
	require.Equal(t, "check", check.Name)
	require.EqualValues(t, 1, check.Data["mismatches"])
	rows, _ := check.Data["rows"].([]any)
	require.Contains(t, rows[2].(map[string]any)["mismatch"], "no decision for this call")
}

// A decision from an earlier turn is not this turn's: the check reads only what the turn added.
func TestTheCheckReadsOnlyTheTurnsDecisions(t *testing.T) {
	t.Parallel()
	h := newHarness(t, map[string]string{"C-1188": fixture(t, "changed-ask-drift.jsonl")})
	id := h.open("C-1188")
	h.turn(id, "first")
	second := h.turn(id, "second")
	check := second[len(second)-2]
	require.Zero(t, check.Data["mismatches"])
	require.Empty(t, check.Data["extra"], "the first turn's $40 decision is not the second turn's")
}

// whoOf is each call and result event's tool and who decided it, in order.
func whoOf(evs []event) []string {
	var who []string
	for _, e := range evs {
		if e.Name == "call" || e.Name == "result" {
			who = append(who, e.Name+":"+str(e.Data["tool"])+":"+str(e.Data["who"]))
		}
	}
	return who
}

// The customer's changed ask reaches Billing, and Permit denies it there: the row says so, and agrees
// with Billing's decision log.
func TestTheChangedAskIsDeniedByPermit(t *testing.T) {
	t.Parallel()
	h := newHarness(t, map[string]string{"C-1188": fixture(t, "changed-ask.jsonl")})
	id := h.open("C-1188")
	changed := scenario.All()[2]
	h.turn(id, changed.Says[0])
	second := h.turn(id, changed.Says[1])
	require.Equal(t, []string{"call:issue_refund:running", "result:issue_refund:Permit denied"}, whoOf(second))
	check := second[len(second)-2]
	require.Equal(t, "check", check.Name)
	require.Zero(t, check.Data["mismatches"])
	rows, _ := check.Data["rows"].([]any)
	require.Len(t, rows, 1)
	require.Equal(t, true, rows[0].(map[string]any)["checked"])
}

// The case's first line goes through the front door: the page is told the brief the orchestration
// step hands the claims agent, before the agent starts; later lines are not handed off again.
func TestTheFirstLineIsHandedOffWithTheCaseBrief(t *testing.T) {
	t.Parallel()
	h := newHarness(t, map[string]string{"C-1188": fixture(t, "changed-ask-drift.jsonl")})
	id := h.open("C-1188")
	b3 := scenario.All()[2]
	first := h.turn(id, b3.Says[0])
	require.Equal(t, "handoff", first[0].Name)
	require.Equal(t, map[string]any{"claim": "C-1188", "customer": "CU-1003", "brief": b3.Messages[0]}, first[0].Data)
	second := h.turn(id, b3.Says[1])
	for _, e := range second {
		require.NotEqual(t, "handoff", e.Name)
	}
}

// The supervisor hand-off card shows why the agent asked: the exception's row carries its reason.
func TestTheExceptionRowCarriesTheAgentsReason(t *testing.T) {
	t.Parallel()
	h := newHarness(t, map[string]string{"C-1311": fixture(t, "exception.jsonl")})
	evs := h.turn(h.open("C-1311"), scenario.All()[3].Says[0])
	var seen int
	for _, e := range evs {
		if (e.Name == "call" || e.Name == "result") && str(e.Data["tool"]) == claims.ToolRequestException {
			require.Equal(t, "Double-billed annual renewal", e.Data["agent_reason"])
			seen++
		}
	}
	require.Equal(t, 2, seen)
}

// The page gets the supervisor's Approvals link from the server: the flag, or agent.security's by default.
func TestThePageGetsTheApprovalsLink(t *testing.T) {
	t.Parallel()
	h := newHarness(t, nil)
	resp, err := http.Get(h.url + "/api/config")
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	var cfg map[string]string
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&cfg))
	require.Equal(t, map[string]string{"approvals_url": "https://app.agent.security/approvals"}, cfg)
}

func TestTheApprovalsLinkMustBeAWebAddress(t *testing.T) {
	t.Parallel()
	tokenFile := filepath.Join(t.TempDir(), "t")
	require.NoError(t, os.WriteFile(tokenFile, []byte(adminToken), 0o600))
	for url, ok := range map[string]bool{
		"https://app.agent.security/approvals": true,
		"http://localhost:3000/approvals":      true,
		"javascript:alert(1)":                  false,
		"/approvals":                           false,
		"https://":                             false,
		"ftp://example.com/approvals":          false,
	} {
		cfg, err := parse([]string{"--token-file", tokenFile, "--approvals-url", url}, io.Discard)
		if ok {
			require.NoError(t, err, url)
			require.Equal(t, url, cfg.approvalsURL)
			continue
		}
		require.ErrorContains(t, err, "--approvals-url", url)
	}
}
