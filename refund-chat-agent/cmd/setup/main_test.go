package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"refundagent/internal/policy"
	"refundagent/internal/settings"
)

func TestChecksAgreeWithThePolicy(t *testing.T) {
	t.Parallel()
	for _, c := range checks() {
		require.Equal(t, c.allow, c.user == policy.AgentUser && policy.Allows(c.action, c.region, c.verification, c.amount), "%+v", c)
	}
}

// permitAPI answers as an empty environment that accepts every write.
func permitAPI(t *testing.T) string {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/v2/api-key/scope":
			_, _ = w.Write([]byte(`{"project_id":"p","environment_id":"e"}`))
		case r.Method == http.MethodGet && r.URL.RawQuery != "":
			_, _ = w.Write([]byte(`[]`))
		case r.Method == http.MethodGet:
			http.NotFound(w, r)
		default:
			_, _ = w.Write([]byte(`{}`))
		}
	}))
	t.Cleanup(srv.Close)
	return srv.URL
}

// A PDP whose limit for one region and action is a dollar off, either way, fails the checks.
func TestChecksCatchALimitADollarOff(t *testing.T) {
	t.Parallel()
	for _, r := range policy.Regions {
		for _, action := range []string{policy.ActionIssue, policy.ActionException} {
			for _, off := range []int{-1, 1} {
				wrong := func(c check) bool {
					amount := c.amount
					if c.region == r.Name && c.action == action {
						amount -= off
					}
					return c.user == policy.AgentUser && policy.Allows(c.action, c.region, c.verification, amount)
				}
				require.True(t, slices.ContainsFunc(checks(), func(c check) bool { return wrong(c) != c.allow }),
					"%s %s, the limit off by %d", r.Name, action, off)
			}
		}
	}
}

// pdp decides as the policy does, once it was asked stale times; before that it denies everything.
func pdp(t *testing.T, stale, status int) string {
	t.Helper()
	var mu sync.Mutex
	asked := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if status != http.StatusOK {
			http.Error(w, "no", status)
			return
		}
		var q struct {
			User     struct{ Key string }
			Action   string
			Resource struct {
				Attributes struct {
					Amount               int
					Region, Verification string
				}
			}
		}
		if err := json.NewDecoder(r.Body).Decode(&q); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		mu.Lock()
		asked++
		loaded := asked > stale
		mu.Unlock()
		a := q.Resource.Attributes
		allow := loaded && q.User.Key == policy.AgentUser && policy.Allows(q.Action, a.Region, a.Verification, a.Amount)
		_ = json.NewEncoder(w).Encode(map[string]bool{"allow": allow})
	}))
	t.Cleanup(srv.Close)
	return srv.URL
}

func TestSetup(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		stale, status int
		wait          time.Duration
		want          string
	}{
		"the PDP loads the policy late": {3, http.StatusOK, 10 * time.Second, ""},
		"the PDP never loads it":        {1 << 30, http.StatusOK, 20 * time.Millisecond, "the PDP answered allow=false"},
		"the PDP has another key":       {0, http.StatusUnauthorized, time.Hour, "run make pdp again"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			dir := t.TempDir()
			require.NoError(t, os.Mkdir(filepath.Join(dir, settings.AgentDir), 0o700))
			s := settings.Settings{APIKey: "not-a-real-key", APIURL: permitAPI(t), PDPURL: pdp(t, tc.stale, tc.status), Host: "acme-support", PublicURL: "https://claims.example.com"}
			var out bytes.Buffer
			err := setup(t.Context(), s, dir, &out, tc.wait, time.Millisecond)
			require.NotContains(t, out.String(), "not-a-real-key")
			require.FileExists(t, filepath.Join(dir, settings.TokenFile))
			require.FileExists(t, filepath.Join(dir, settings.AgentDir, ".mcp.json"))
			if tc.want != "" {
				require.ErrorContains(t, err, tc.want)
				return
			}
			require.NoError(t, err)
			require.Contains(t, out.String(), "https://claims.example.com/mcp")
		})
	}
}
