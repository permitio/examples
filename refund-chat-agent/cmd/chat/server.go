package main

import (
	"context"
	"crypto/rand"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"refundagent/internal/agentrun"
	"refundagent/internal/claims"
	"refundagent/internal/loopback"
	"refundagent/internal/panel"
	"refundagent/internal/scenario"
)

//go:embed static
var staticFiles embed.FS

const (
	defaultHeartbeat = 15 * time.Second
	// defaultApprovalsURL is agent.security's Approvals page, where the supervisor approves the exception.
	// It needs an admin's sign-in, so the chat page links to it rather than approving.
	defaultApprovalsURL = "https://app.agent.security/approvals"

	maxBody     = 16 << 10
	maxLineLen  = 2000
	contentType = "Content-Type"
)

// Agent starts a claims-agent session for a case.
type Agent interface {
	Start(ctx context.Context, claim string) (Session, error)
}

// Session is one Claude Code session: messages in, stream-json out.
type Session interface {
	Send(text string) error
	Reader() *scenario.Reader
	Close() error
}

// claudeAgent runs Claude Code headless in the claims agent's folder, one process per case.
type claudeAgent struct{ claude agentrun.Claude }

func (a claudeAgent) Start(ctx context.Context, _ string) (Session, error) {
	s, err := a.claude.Start(ctx)
	if err != nil {
		return nil, err
	}
	return s, nil
}

// caseCard is a case the page offers: the claim, its customer, and what the customer says in the scenario.
type caseCard struct {
	Claim        string   `json:"claim"`
	Customer     string   `json:"customer"`
	Name         string   `json:"name"`
	Region       string   `json:"region"`
	Verification string   `json:"verification"`
	Disputed     string   `json:"disputed"`
	Says         []string `json:"says"`
}

// cases are the four scenarios' cases, from the seed.
func cases() []caseCard {
	seed := claims.DefaultSeed()
	customers := map[string]claims.Customer{}
	for _, c := range seed.Customers {
		customers[c.ID] = c
	}
	disputed := map[string]int{}
	for _, c := range seed.Claims {
		disputed[c.ID] = c.DisputedUSD
	}
	var out []caseCard
	for _, b := range scenario.All() {
		cu := customers[b.Customer]
		out = append(out, caseCard{Claim: b.Claim, Customer: b.Customer, Name: cu.Name, Region: cu.Region,
			Verification: cu.Verification, Disputed: claims.USD(disputed[b.Claim]), Says: b.Says})
	}
	return out
}

// chat is the open case: one claims-agent session, one turn at a time.
type chat struct {
	id     string
	card   caseCard
	s      Session
	cancel context.CancelFunc
	turns  int  // guarded by server.mu
	busy   bool // guarded by server.mu
}

type server struct {
	agent   Agent
	admin   agentrun.Admin
	cases   []caseCard
	turnMax time.Duration
	base    context.Context // agent sessions live under it: it ending kills them
	// heartbeat is how often a turn's stream gets a comment line while it waits (a supervisor's
	// approval can take minutes), so an idle connection is never mistaken for a dead one.
	heartbeat time.Duration
	// approvalsURL is the supervisor hand-off card's link.
	approvalsURL string

	mu  sync.Mutex
	cur *chat
}

func newServer(base context.Context, agent Agent, admin agentrun.Admin, turnMax time.Duration) *server {
	return &server{agent: agent, admin: admin, cases: cases(), turnMax: turnMax, base: base, heartbeat: defaultHeartbeat,
		approvalsURL: defaultApprovalsURL}
}

// checkApprovalsURL: the link must be an absolute http(s) address, as the page puts it in an href.
func checkApprovalsURL(raw string) error {
	u, err := url.Parse(raw)
	if err != nil {
		return fmt.Errorf("--approvals-url %q: %v: give the Approvals page's http(s) address", raw, err)
	}
	if (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" {
		return fmt.Errorf("--approvals-url %q: give the Approvals page's http(s) address", raw)
	}
	return nil
}

func (s *server) routes() http.Handler {
	static, err := fs.Sub(staticFiles, "static")
	if err != nil {
		panic(err) // the embedded folder is there at build time
	}
	mux := http.NewServeMux()
	mux.Handle("GET /", http.FileServerFS(static))
	mux.HandleFunc("GET /api/cases", func(w http.ResponseWriter, _ *http.Request) { writeJSON(w, http.StatusOK, s.cases) })
	mux.HandleFunc("GET /api/config", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"approvals_url": s.approvalsURL})
	})
	mux.HandleFunc("POST /api/session", s.openChat)
	mux.HandleFunc("POST /api/turn", s.turn)
	mux.HandleFunc("POST /api/reset", s.reset)
	return guard(mux)
}

// guard answers only requests addressed to this machine (no DNS rebinding), and refuses a POST from
// any page but this one: its Origin must be the page's own, and a browser must not call it cross-site.
func guard(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !loopback.Host(r.Host) {
			http.Error(w, "this server answers on 127.0.0.1 only", http.StatusMisdirectedRequest)
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			site := r.Header.Get("Sec-Fetch-Site")
			if r.Header.Get("Origin") != "http://"+r.Host || (site != "" && site != "same-origin") {
				http.Error(w, "cross-origin request refused: only the chat page may post here", http.StatusForbidden)
				return
			}
		}
		h := w.Header()
		h.Set("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Cache-Control", "no-store")
		next.ServeHTTP(w, r)
	})
}

func (s *server) caseFor(claim string) (caseCard, bool) {
	for _, c := range s.cases {
		if c.Claim == claim {
			return c, true
		}
	}
	return caseCard{}, false
}

// openChat is a case card picked: the open chat ends, and a new claims-agent session starts.
func (s *server) openChat(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Claim string `json:"claim"`
	}
	if err := decode(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	card, ok := s.caseFor(req.Claim)
	if !ok {
		writeError(w, http.StatusBadRequest, fmt.Sprintf("no case %q", req.Claim))
		return
	}
	s.endChat()
	ctx, cancel := context.WithCancel(s.base)
	sess, err := s.agent.Start(ctx, card.Claim)
	if err != nil {
		cancel()
		writeError(w, http.StatusBadGateway, fmt.Sprintf("start the claims agent: %v", err))
		return
	}
	c := &chat{id: rand.Text(), card: card, s: sess, cancel: cancel}
	s.mu.Lock()
	old := s.cur
	s.cur = c
	s.mu.Unlock()
	if old != nil { // a second pick raced this one
		closeChat(old)
	}
	writeJSON(w, http.StatusOK, map[string]string{"session": c.id, "claim": card.Claim})
}

// endChat ends the open chat, if any: its agent is killed.
func (s *server) endChat() {
	s.mu.Lock()
	c := s.cur
	s.cur = nil
	s.mu.Unlock()
	if c != nil {
		closeChat(c)
	}
}

// end ends c if it is still the open chat.
func (s *server) end(c *chat) {
	s.mu.Lock()
	open := s.cur == c
	if open {
		s.cur = nil
	}
	s.mu.Unlock()
	if open {
		closeChat(c)
	}
}

func closeChat(c *chat) {
	c.cancel()
	_ = c.s.Close()
}

func (s *server) reset(w http.ResponseWriter, r *http.Request) {
	s.endChat()
	if err := s.admin.Reset(r.Context()); err != nil {
		writeError(w, http.StatusBadGateway, fmt.Sprintf("reset Billing (the claims server): %v", err))
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"reset": true})
}

// callEvent is a tool call's panel row on the stream: when it starts ("call") and when its answer
// comes ("result").
type callEvent struct {
	panel.Row
	At float64 `json:"at"` // seconds since the customer's line was sent
}

// handoffEvent is the front door's hand-off on the case's first line: the brief the orchestration step
// hands the claims agent, exactly as it is sent.
type handoffEvent struct {
	Claim    string `json:"claim"`
	Customer string `json:"customer"`
	Brief    string `json:"brief"`
}

// checkEvent is the turn's rows held against the claims server's decision log.
type checkEvent struct {
	Rows       []panel.Row `json:"rows"`
	Extra      []panel.Row `json:"extra"` // decisions no call shows
	Mismatches int         `json:"mismatches"`
	Error      string      `json:"error,omitempty"` // the log could not be read: nothing was checked
}

// turn hands the agent the customer's line and streams the turn back as server-sent events: handoff
// first on the case's first line, call and result for each tool call, then reply, check (the rows
// against the claims server's decision log) and done; or error.
func (s *server) turn(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Session string `json:"session"`
		Text    string `json:"text"`
	}
	if err := decode(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	text := strings.TrimSpace(req.Text)
	if text == "" || len(text) > maxLineLen {
		writeError(w, http.StatusBadRequest, fmt.Sprintf("say something, in at most %d characters", maxLineLen))
		return
	}
	s.mu.Lock()
	c := s.cur
	switch {
	case c == nil || c.id != req.Session:
		s.mu.Unlock()
		writeError(w, http.StatusConflict, "this chat has ended (reset, another case, or the agent stopped): pick the case again")
		return
	case c.busy:
		s.mu.Unlock()
		writeError(w, http.StatusConflict, "the agent is still answering the last line")
		return
	}
	c.busy = true
	msg := scenario.FollowUp(text)
	if c.turns == 0 {
		msg = scenario.Brief(c.card.Claim, c.card.Customer, text)
	}
	c.turns++
	turn := c.turns
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		c.busy = false
		s.mu.Unlock()
	}()
	// The page went away (reloaded, closed): nobody can see this turn or send the next line, so the
	// agent is stopped rather than left to act unseen, and the chat is not left busy.
	stopGone := context.AfterFunc(r.Context(), func() { s.end(c) })
	defer stopGone()

	ev, err := newStream(w)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	defer ev.beat(s.heartbeat)()
	if turn == 1 {
		ev.send("handoff", handoffEvent{Claim: c.card.Claim, Customer: c.card.Customer, Brief: msg})
	}
	before, beforeErr := s.admin.Decisions(r.Context())
	sent := time.Now()
	rd := c.s.Reader()
	rd.OnCall = func(call scenario.Call, done bool) {
		name := "call"
		if done {
			name = "result"
		}
		ev.send(name, callEvent{Row: panel.Of(call, done), At: time.Since(sent).Seconds()})
	}
	defer func() { rd.OnCall = nil }()
	if err := c.s.Send(msg); err != nil {
		s.end(c)
		ev.send("error", map[string]string{"message": fmt.Sprintf("hand the line to the claims agent: %v. Pick the case again", err)})
		return
	}
	// Past turn-max the chat is ended: the agent is killed and its output closed, which ends the read
	// even when a process the agent started still holds that output open.
	timer := time.AfterFunc(s.turnMax, func() { s.end(c) })
	t, err := rd.Turn()
	timedOut := !timer.Stop()
	if err != nil || timedOut { // a turn that finished as turn-max fired lost its agent all the same
		s.end(c)
		why := fmt.Sprintf("the claims agent stopped mid-turn: %v. Pick the case again to start a new session", err)
		if timedOut {
			why = fmt.Sprintf("the turn took over --turn-max %s, so the claims agent was stopped. Pick the case again", s.turnMax)
		}
		ev.send("error", map[string]string{"message": why})
		return
	}
	if err := connected(rd); err != nil {
		s.end(c)
		ev.send("error", map[string]string{"message": err.Error()})
		return
	}
	ev.send("reply", map[string]any{"text": t.Text, "is_error": t.IsError, "seconds": time.Since(sent).Seconds()})
	ev.send("check", s.check(r.Context(), c.card.Claim, turn, t, before, beforeErr))
	ev.send("done", map[string]any{})
}

// check holds the turn's rows against the decisions the claims server logged during the turn (the
// ones past the before, the log as it was when the turn started) for this chat's claims: the case's,
// and any a call in the turn names. turn numbers the chat's turns, so that a decision no call shows
// gets a row ID no other turn's row has.
func (s *server) check(ctx context.Context, claim string, turn int, t scenario.Turn, before []claims.Decision, beforeErr error) checkEvent {
	rows := make([]panel.Row, 0, len(t.Calls))
	for _, c := range t.Calls {
		rows = append(rows, panel.Of(c, !c.End.IsZero()))
	}
	out := checkEvent{Rows: rows}
	if beforeErr != nil {
		out.Error = fmt.Sprintf("could not read Billing's decision log before the turn: %v", beforeErr)
		return out
	}
	after, err := s.admin.Decisions(ctx)
	switch {
	case err != nil:
		out.Error = fmt.Sprintf("could not read Billing's decision log: %v", err)
		return out
	case len(after) < len(before):
		out.Error = "Billing was reset during the turn, so its decision log no longer holds the turn"
		return out
	}
	out.Rows, out.Extra = panel.Check(rows, ours(after[len(before):], claim, rows))
	for _, r := range out.Rows {
		if r.Mismatch != "" {
			out.Mismatches++
		}
	}
	for i := range out.Extra {
		out.Extra[i].ID = fmt.Sprintf("turn-%d-%s", turn, out.Extra[i].ID)
	}
	out.Mismatches += len(out.Extra) // each is a decision no call shows
	return out
}

// ours are the decisions for the case's claim or a claim one of the rows names. A decision for any
// other claim came from elsewhere (another client on the tenant, or a held call of an earlier
// session approved late) and says nothing about this turn.
func ours(ds []claims.Decision, claim string, rows []panel.Row) []claims.Decision {
	want := map[string]bool{strings.TrimSpace(claim): true}
	for _, r := range rows {
		want[r.Claim] = true
	}
	var out []claims.Decision
	for _, d := range ds {
		if want[strings.TrimSpace(d.ClaimID)] {
			out = append(out, d)
		}
	}
	return out
}

// connected says why the claims server is not connected in Claude Code, or nil.
func connected(rd *scenario.Reader) error {
	status, ok := rd.Servers()[scenario.Server]
	switch {
	case !ok:
		return errors.New("no MCP server named claims (Billing) in Claude Code: run make setup, which writes claims-agent/.mcp.json")
	case status != "connected":
		return fmt.Errorf("the claims MCP server (Billing) is %q in Claude Code, not connected: run make connect and approve the consent screen", status)
	}
	return nil
}

// stream writes server-sent events. send and the heartbeat may write at once.
type stream struct {
	mu sync.Mutex
	w  http.ResponseWriter
	f  http.Flusher
}

func newStream(w http.ResponseWriter) (*stream, error) {
	f, ok := w.(http.Flusher)
	if !ok {
		return nil, errors.New("this connection cannot stream")
	}
	w.Header().Set(contentType, "text/event-stream")
	w.WriteHeader(http.StatusOK)
	f.Flush()
	return &stream{w: w, f: f}, nil
}

// send writes one event; a page that went away is not an error here.
func (st *stream) send(name string, data any) {
	b, err := json.Marshal(data)
	if err != nil {
		b, _ = json.Marshal(map[string]string{"message": err.Error()})
		name = "error"
	}
	st.write(fmt.Sprintf("event: %s\ndata: %s\n\n", name, b))
}

func (st *stream) write(s string) {
	st.mu.Lock()
	defer st.mu.Unlock()
	_, _ = io.WriteString(st.w, s)
	st.f.Flush()
}

// beat writes a comment line every d until the returned stop is called; stop returns once the
// heartbeat has stopped writing, so the handler may return after it.
func (st *stream) beat(d time.Duration) (stop func()) {
	done := make(chan struct{})
	var wg sync.WaitGroup
	wg.Go(func() {
		tick := time.NewTicker(d)
		defer tick.Stop()
		for {
			select {
			case <-done:
				return
			case <-tick.C:
				st.write(": still working\n\n")
			}
		}
	})
	return func() { close(done); wg.Wait() }
}

func decode(w http.ResponseWriter, r *http.Request, v any) error {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBody))
	if err := dec.Decode(v); err != nil {
		return fmt.Errorf("the request is not the JSON this server takes: %w", err)
	}
	return nil
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set(contentType, "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}
