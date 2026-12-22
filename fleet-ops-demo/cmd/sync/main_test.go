package main

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/permitio/permit-golang/v2"

	"fleetops/internal/settings"
)

// fakeAPI answers like Permit's API for an environment key of project "fleet" (id p-1),
// environment "demo" (id e-1).
func fakeAPI(t *testing.T, scope string, handle func(w http.ResponseWriter, r *http.Request) bool) *permit.Client {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer permit_key_test" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		if handle != nil && handle(w, r) {
			return
		}
		switch r.URL.Path {
		case "/v2/api-key/scope":
			_, _ = w.Write([]byte(scope))
		case "/v2/projects/p-1":
			_, _ = w.Write([]byte(`{"id":"p-1","key":"fleet","name":"Fleet","organization_id":"o-1","created_at":"2026-01-01T00:00:00Z","updated_at":"2026-01-01T00:00:00Z"}`))
		case "/v2/projects/p-1/envs/e-1":
			_, _ = w.Write([]byte(`{"id":"e-1","key":"demo","name":"Demo","organization_id":"o-1","project_id":"p-1","created_at":"2026-01-01T00:00:00Z","updated_at":"2026-01-01T00:00:00Z"}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	t.Cleanup(srv.Close)
	client, err := settings.Client(settings.Settings{APIKey: "permit_key_test", APIURL: srv.URL, PDPURL: srv.URL})
	if err != nil {
		t.Fatal(err)
	}
	return client
}

const envScope = `{"organization_id":"o-1","project_id":"p-1","environment_id":"e-1"}`

func TestScopeOf(t *testing.T) {
	scope, err := scopeOf(t.Context(), fakeAPI(t, envScope, nil))
	if err != nil {
		t.Fatal(err)
	}
	want := keyScope{ProjectID: "p-1", ProjectKey: "fleet", EnvID: "e-1", EnvKey: "demo", EnvName: "Demo"}
	if scope != want {
		t.Fatalf("got %+v, want %+v", scope, want)
	}
	if _, err := scopeOf(t.Context(), fakeAPI(t, `{"organization_id":"o-1","project_id":"p-1"}`, nil)); err == nil {
		t.Fatal("a project key passed as an environment's key")
	}
}

// setup and reset delete what the seed doesn't have: they stop when .env names another project or
// environment than the key's.
func TestScopeCheck(t *testing.T) {
	scope := keyScope{ProjectID: "p-1", ProjectKey: "fleet", EnvID: "e-1", EnvKey: "demo", EnvName: "Demo"}
	for name, tc := range map[string]struct {
		project, env string
		ok           bool
	}{
		"keys match":            {"fleet", "demo", true},
		"IDs match":             {"p-1", "e-1", true},
		"not set":               {"", "", true},
		"another environment":   {"fleet", "production", false},
		"another project":       {"customer", "demo", false},
		"only the env, another": {"", "production", false},
	} {
		t.Run(name, func(t *testing.T) {
			if err := scope.check(tc.project, tc.env); (err == nil) != tc.ok {
				t.Fatalf("got %v, want ok=%v", err, tc.ok)
			}
		})
	}
}

// pruneSchema deletes what the schema doesn't have, so it must stop, with nothing deleted, when it
// can't read what Permit holds.
func TestPruneStopsOnAFailedList(t *testing.T) {
	client := fakeAPI(t, envScope, func(w http.ResponseWriter, r *http.Request) bool {
		if r.Method == http.MethodDelete {
			t.Errorf("deleted after a failed list: %s", r.URL.Path)
		}
		if r.URL.Path != "/v2/facts/p-1/e-1/set_rules" {
			return false
		}
		if r.URL.Query().Get("page") == "1" {
			_, _ = w.Write([]byte(`[{"id":"1","key":"k","user_set":"u","permission":"asset:view","resource_set":"r","organization_id":"o-1",` +
				`"project_id":"p-1","environment_id":"e-1","created_at":"2026-01-01T00:00:00Z","updated_at":"2026-01-01T00:00:00Z"}]`))
			return true
		}
		w.WriteHeader(http.StatusForbidden)
		return true
	})
	err := pruneSchema(t.Context(), client)
	if !errors.Is(err, permit.ErrForbidden) || !strings.Contains(err.Error(), "listing condition set rules") {
		t.Fatalf("got %v, want the 403 of the second page and what was listed", err)
	}
}
