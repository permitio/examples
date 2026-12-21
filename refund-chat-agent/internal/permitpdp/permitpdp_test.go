package permitpdp_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"refundagent/internal/permitpdp"
)

const key = "not-a-real-key-SECRET"

var (
	refund   = permitpdp.Resource{Type: "refund", Key: "C-1042", Tenant: "default"}
	question = permitpdp.Question{User: "claims-agent", Action: "issue", Resource: refund}
)

// allowedRequest is the body of POST /allowed as Permit's PDP documents it.
type allowedRequest struct {
	User struct {
		Key string `json:"key"`
	} `json:"user"`
	Action   string             `json:"action"`
	Resource permitpdp.Resource `json:"resource"`
	Context  map[string]any     `json:"context"`
}

// fakePDP answers POST /allowed with handle, after checking the bearer key; it counts the requests.
func fakePDP(t *testing.T, handle func(w http.ResponseWriter, req allowedRequest)) (*httptest.Server, *atomic.Int32) {
	t.Helper()
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.Method != http.MethodPost || r.URL.Path != "/allowed" {
			http.Error(w, "not found", http.StatusNotFound)
			return
		}
		if r.Header.Get("Authorization") != "Bearer "+key {
			http.Error(w, `{"detail":"invalid api key"}`, http.StatusUnauthorized)
			return
		}
		var req allowedRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		handle(w, req)
	}))
	t.Cleanup(srv.Close)
	return srv, &calls
}

func answer(allow bool) func(http.ResponseWriter, allowedRequest) {
	return func(w http.ResponseWriter, _ allowedRequest) {
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprintf(w, `{"allow":%t,"query":{},"debug":{},"result":%t}`, allow, allow)
	}
}

// Ask sends the PDP's documented check, the user key, the action and the resource in its tenant, with
// the environment's key as a Bearer token, and returns the PDP's allow.
func TestAskAsksThePDP(t *testing.T) {
	t.Parallel()
	var got allowedRequest
	srv, _ := fakePDP(t, func(w http.ResponseWriter, req allowedRequest) {
		got = req
		answer(req.Action == "issue")(w, req)
	})
	c := &permitpdp.Client{URL: srv.URL, Key: key}

	allow, err := c.Ask(t.Context(), question)
	require.NoError(t, err)
	require.True(t, allow)
	require.Equal(t, "claims-agent", got.User.Key)
	require.Equal(t, "issue", got.Action)
	require.Equal(t, refund, got.Resource)
	require.NotNil(t, got.Context, "the documented empty context")

	allow, err = c.Ask(t.Context(), permitpdp.Question{User: "claims-agent", Action: "issue_exception", Resource: refund})
	require.NoError(t, err)
	require.False(t, allow)
}

// Ask sends the user's and the resource's attributes with the check, for the PDP's attribute-based
// rules, and leaves them out of a question without any.
func TestAskSendsAttributes(t *testing.T) {
	t.Parallel()
	var bodies []map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// assert, not require: the handler runs on the server's goroutine, not the test's.
		assert.Equal(t, "Bearer "+key, r.Header.Get("Authorization"))
		var body map[string]any
		if !assert.NoError(t, json.NewDecoder(r.Body).Decode(&body)) {
			http.Error(w, "the body is not JSON", http.StatusBadRequest)
			return
		}
		bodies = append(bodies, body)
		io.WriteString(w, `{"allow":true}`)
	}))
	t.Cleanup(srv.Close)
	c := &permitpdp.Client{URL: srv.URL, Key: key}

	allow, err := c.Ask(t.Context(), permitpdp.Question{
		User: "claims-agent", UserAttributes: map[string]any{"team": "support"},
		Action: "issue", Resource: refund, ResourceAttributes: map[string]any{"region": "US", "verification": "otp"},
	})
	require.NoError(t, err)
	require.True(t, allow)
	_, err = c.Ask(t.Context(), question)
	require.NoError(t, err)

	require.Len(t, bodies, 2)
	require.Equal(t, map[string]any{"key": "claims-agent", "attributes": map[string]any{"team": "support"}}, bodies[0]["user"])
	require.Equal(t, map[string]any{"type": "refund", "key": "C-1042", "tenant": "default",
		"attributes": map[string]any{"region": "US", "verification": "otp"}}, bodies[0]["resource"])
	require.Equal(t, "issue", bodies[0]["action"])
	require.Equal(t, map[string]any{"key": "claims-agent"}, bodies[1]["user"])
	require.Equal(t, map[string]any{"type": "refund", "key": "C-1042", "tenant": "default"}, bodies[1]["resource"])
}

// Every way the PDP can fail to decide is an error that says why and never shows the key, even when
// the PDP's own answer quotes it.
func TestAskFailsWithoutLeakingTheKey(t *testing.T) {
	t.Parallel()
	tests := []struct {
		name   string
		handle func(http.ResponseWriter, *http.Request)
		want   string
	}{
		{name: "error status quoting the key", handle: func(w http.ResponseWriter, r *http.Request) {
			http.Error(w, `{"detail":"rejected `+r.Header.Get("Authorization")+`"}`, http.StatusForbidden)
		}, want: "HTTP 403"},
		{name: "error status quoting the key where the answer is cut", handle: func(w http.ResponseWriter, r *http.Request) {
			http.Error(w, strings.Repeat("x", 185)+r.Header.Get("Authorization"), http.StatusForbidden)
		}, want: "HTTP 403"},
		{name: "no decision", handle: func(w http.ResponseWriter, _ *http.Request) {
			io.WriteString(w, `{"query":{}}`)
		}, want: "no decision"},
		{name: "not JSON", handle: func(w http.ResponseWriter, _ *http.Request) {
			io.WriteString(w, `<html>gateway</html>`)
		}, want: "no decision"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			srv := httptest.NewServer(http.HandlerFunc(tt.handle))
			t.Cleanup(srv.Close)
			_, err := (&permitpdp.Client{URL: srv.URL, Key: key}).Ask(t.Context(), question)
			require.ErrorContains(t, err, tt.want)
			require.NotContains(t, err.Error(), key[:5])
		})
	}
}

// An error status is a *StatusError, so a caller can tell a refused key from a PDP that fails, and it
// holds no key, even when the PDP's answer quotes it.
func TestAskReportsAnErrorStatus(t *testing.T) {
	t.Parallel()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, `{"detail":"rejected `+r.Header.Get("Authorization")+`"}`, http.StatusUnauthorized)
	}))
	t.Cleanup(srv.Close)
	_, err := (&permitpdp.Client{URL: srv.URL, Key: key}).Ask(t.Context(), question)
	se, ok := errors.AsType[*permitpdp.StatusError](err)
	require.True(t, ok, "%v", err)
	require.Equal(t, http.StatusUnauthorized, se.Status)
	require.Equal(t, srv.URL, se.URL)
	require.Equal(t, `{"detail":"rejected Bearer [redacted]"}`, se.Snippet)
	require.Equal(t, "the Permit PDP at "+srv.URL+` answered HTTP 401: {"detail":"rejected Bearer [redacted]"}`, err.Error())
}

// Without a key there is nothing to ask with: the client says so and sends nothing.
func TestAskWithoutAKeyAsksNothing(t *testing.T) {
	t.Parallel()
	srv, calls := fakePDP(t, answer(true))
	for _, c := range []*permitpdp.Client{nil, {URL: srv.URL}, {Key: key}} {
		_, err := c.Ask(t.Context(), question)
		require.ErrorIs(t, err, permitpdp.ErrNotConfigured)
	}
	require.Zero(t, calls.Load())
}

// A PDP that does not answer in time is an error naming the wait, not a hang.
func TestAskGivesUpOnASlowPDP(t *testing.T) {
	t.Parallel()
	release := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		select { // never answers: the client must give up on its own
		case <-release:
		case <-r.Context().Done():
		}
	}))
	t.Cleanup(srv.Close)
	t.Cleanup(func() { close(release) }) // runs first, so Close does not wait on the handler
	c := &permitpdp.Client{URL: srv.URL, Key: key, Timeout: 50 * time.Millisecond}
	start := time.Now()
	_, err := c.Ask(t.Context(), question)
	require.ErrorContains(t, err, "did not answer within 50ms")
	require.Less(t, time.Since(start), 2*time.Second)
	require.Equal(t, 3*time.Second, permitpdp.DefaultTimeout)
}

// A check its caller stops, such as a wait that runs out, says so: it is not the PDP that did not answer
// in time.
func TestAskSaysWhenItsCallerStopsIt(t *testing.T) {
	t.Parallel()
	release := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		select {
		case <-release:
		case <-r.Context().Done():
		}
	}))
	t.Cleanup(srv.Close)
	t.Cleanup(func() { close(release) })
	ctx, cancel := context.WithTimeout(t.Context(), 50*time.Millisecond)
	defer cancel()
	_, err := (&permitpdp.Client{URL: srv.URL, Key: key, Timeout: time.Minute}).Ask(ctx, question)
	require.ErrorIs(t, err, context.DeadlineExceeded)
	require.ErrorContains(t, err, "the check was stopped")
	require.NotContains(t, err.Error(), "did not answer within")
}

// A redirect is not followed, so the key never goes to a host it was not meant for.
func TestAskFollowsNoRedirect(t *testing.T) {
	t.Parallel()
	var elsewhere atomic.Int32
	other := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { elsewhere.Add(1) }))
	t.Cleanup(other.Close)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, other.URL+"/allowed", http.StatusTemporaryRedirect)
	}))
	t.Cleanup(srv.Close)
	_, err := (&permitpdp.Client{URL: srv.URL, Key: key}).Ask(t.Context(), question)
	require.ErrorContains(t, err, "HTTP 307")
	require.Zero(t, elsewhere.Load())
}

// The key only travels over https, or over http to this machine (a local PDP or a test double).
func TestCheckURL(t *testing.T) {
	t.Parallel()
	for _, ok := range []string{"https://pdp.example.com", "http://127.0.0.1:7766", "http://localhost:7766/"} {
		require.NoError(t, permitpdp.CheckURL(ok), ok)
	}
	for _, bad := range []string{"http://pdp.example.com", "ftp://127.0.0.1", "https://user:pw@pdp.example.com", "https://", "not a url"} {
		require.Error(t, permitpdp.CheckURL(bad), bad)
	}
}

// The key never prints, however the client or the key is formatted or logged.
func TestTheKeyNeverPrints(t *testing.T) {
	t.Parallel()
	c := &permitpdp.Client{URL: "https://pdp.example.com", Key: key}
	var logged bytes.Buffer
	slog.New(slog.NewTextHandler(&logged, nil)).Info("pdp", "client", c, "key", c.Key)
	slog.New(slog.NewJSONHandler(&logged, nil)).Info("pdp", "client", c, "key", c.Key)
	b, err := json.Marshal(c)
	require.NoError(t, err)
	for _, out := range []string{fmt.Sprintf("%v %+v %#v %s %q %x", c, *c, c, c.Key, c.Key, c.Key), logged.String(), string(b)} {
		require.NotContains(t, out, key)
		require.NotContains(t, strings.ToLower(out), strings.ToLower(fmt.Sprintf("%x", key)))
	}
	require.Contains(t, c.String(), "https://pdp.example.com")
}

func TestErrNotConfiguredSaysHowToFixIt(t *testing.T) {
	t.Parallel()
	require.Contains(t, permitpdp.ErrNotConfigured.Error(), "API key")
}
