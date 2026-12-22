package permitclient_test

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/permitio/permit-golang/v2"

	"goquickstart/internal/config"
	"goquickstart/internal/permitclient"
)

// stubAPI answers the API key scope request and the request for the blog resource with status.
func stubAPI(t *testing.T, status int) config.Settings {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/v2/api-key/scope":
			_, _ = io.WriteString(w,
				`{"organization_id": "org", "project_id": "proj", "environment_id": "env"}`)
		case "/v2/schema/proj/env/resources/blog":
			w.WriteHeader(status)
			_, _ = io.WriteString(w, `{"key": "blog", "name": "blog", "id": "id", `+
				`"organization_id": "org", "project_id": "proj", "environment_id": "env", `+
				`"created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-01T00:00:00Z"}`)
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(server.Close)
	return config.Settings{APIKey: "test-key-not-a-secret", APIURL: server.URL, PDPURL: server.URL}
}

func TestResourceExists(t *testing.T) {
	cases := map[string]struct {
		status  int
		want    bool
		wantErr bool
	}{
		"exists":       {http.StatusOK, true, false},
		"missing":      {http.StatusNotFound, false, false},
		"server error": {http.StatusInternalServerError, false, true},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			client, err := permitclient.New(stubAPI(t, c.status))
			if err != nil {
				t.Fatal(err)
			}
			defer client.Close()
			got, err := client.ResourceExists(context.Background(), "blog")
			if (err != nil) != c.wantErr || got != c.want {
				t.Errorf("ResourceExists = %v, %v; want %v, error %v", got, err, c.want, c.wantErr)
			}
		})
	}
}

func TestNewRefusesAURLWithoutAScheme(t *testing.T) {
	_, err := permitclient.New(config.Settings{
		APIKey: "test-key-not-a-secret", APIURL: "http://localhost:8000", PDPURL: "localhost:7766",
	})
	if !errors.Is(err, permit.ErrInvalidConfig) {
		t.Errorf("New = %v, want an invalid configuration", err)
	}
}
