package main

import (
	"bytes"
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/require"

	"refundagent/internal/settings"
)

const adminToken = "test-test-test-test-test-test-test-test"

var good = settings.Settings{APIKey: "not-a-real-key", PDPURL: "http://127.0.0.1:7766", Host: "acme-support", PublicURL: "https://claims.example.com"}

func TestParse(t *testing.T) {
	t.Parallel()
	var stderr bytes.Buffer
	cfg, err := parse(nil, good, adminToken, &stderr)
	require.NoError(t, err, stderr.String())
	require.Equal(t, "127.0.0.1:8080", cfg.addr)
	require.Equal(t, "127.0.0.1:8081", cfg.adminAddr)

	for name, tc := range map[string]struct {
		args  []string
		token string
		says  string
	}{
		"short admin token": {nil, "short", settings.TokenFile},
		"public addr":       {[]string{"--addr", "0.0.0.0:8080"}, adminToken, "--addr"},
		"public admin addr": {[]string{"--admin-addr", "0.0.0.0:8081"}, adminToken, "--admin-addr"},
		"an argument":       {[]string{"x"}, adminToken, "unexpected argument"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			var stderr bytes.Buffer
			_, err := parse(tc.args, good, tc.token, &stderr)
			require.Error(t, err)
			require.Contains(t, stderr.String(), tc.says)
			require.NotContains(t, stderr.String(), adminToken)
		})
	}
}

func TestPDPReady(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		status int
		ok     bool
	}{
		"healthy":     {http.StatusOK, true},
		"not healthy": {http.StatusServiceUnavailable, false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			pdp := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path != "/healthy" {
					http.NotFound(w, r)
					return
				}
				w.WriteHeader(tc.status)
			}))
			t.Cleanup(pdp.Close)
			err := pdpReady(pdp.URL)(httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/readyz", nil))
			if tc.ok {
				require.NoError(t, err)
			} else {
				require.ErrorContains(t, err, "is not ready: HTTP 503")
			}
		})
	}
	t.Run("unreachable", func(t *testing.T) {
		t.Parallel()
		pdp := httptest.NewServer(http.NotFoundHandler())
		url := pdp.URL
		pdp.Close()
		err := pdpReady(url)(httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/readyz", nil))
		require.ErrorContains(t, err, "the Permit PDP at "+url)
	})
}

// run serves the public handler where the tunnel points and the admin one on the other address, until its
// context ends, then exits 0; a bad command line exits 2 before it listens.
func TestRun(t *testing.T) {
	t.Parallel()
	var stdout, stderr bytes.Buffer
	require.Equal(t, 2, run(t.Context(), []string{"--nope"}, good, adminToken, &stdout, &stderr, nil))

	pdp := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	t.Cleanup(pdp.Close)
	s := good
	s.PDPURL = pdp.URL
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	addrs, code := make(chan [2]string, 1), make(chan int, 1)
	stderr.Reset()
	go func() {
		code <- run(ctx, []string{"--addr", "127.0.0.1:0", "--admin-addr", "127.0.0.1:0"}, s, adminToken, &stdout, &stderr,
			func(public, admin net.Addr) { addrs <- [2]string{public.String(), admin.String()} })
	}()
	var public, admin string
	select {
	case a := <-addrs:
		public, admin = a[0], a[1]
	case c := <-code:
		t.Fatalf("run exited %d before it listened: %s", c, stderr.String())
	}
	for _, tc := range []struct {
		addr, path string
		want       int
	}{
		{public, "/readyz", http.StatusOK},
		{public, "/admin/decisions", http.StatusNotFound},
		{admin, "/admin/decisions", http.StatusOK},
	} {
		req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, "http://"+tc.addr+tc.path, nil)
		require.NoError(t, err)
		req.Header.Set("Authorization", "Bearer "+adminToken)
		resp, err := http.DefaultClient.Do(req)
		require.NoError(t, err)
		_ = resp.Body.Close()
		require.Equal(t, tc.want, resp.StatusCode, tc.path)
	}
	cancel()
	require.Equal(t, 0, <-code)
}
