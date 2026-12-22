package server_test

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/permitio/permit-golang/v2"

	"goquickstart/internal/blog"
	"goquickstart/internal/config"
	"goquickstart/internal/demo"
	"goquickstart/internal/permitclient"
	"goquickstart/internal/permittest"
	"goquickstart/internal/server"
)

// pdpRequest is the body the SDK posts to the PDP's /allowed.
type pdpRequest struct {
	User struct {
		Key string `json:"key"`
	} `json:"user"`
	Action   string          `json:"action"`
	Resource permit.Resource `json:"resource"`
}

// stubPDP answers /allowed as the policy in main.tf does, or with failStatus when it is set.
type stubPDP struct {
	mu         sync.Mutex
	requests   []pdpRequest
	failStatus int
}

func (s *stubPDP) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost || r.URL.Path != "/allowed" {
		http.NotFound(w, r)
		return
	}
	var request pdpRequest
	if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	s.mu.Lock()
	s.requests = append(s.requests, request)
	failStatus := s.failStatus
	s.mu.Unlock()
	if failStatus != 0 {
		http.Error(w, "unavailable", failStatus)
		return
	}
	roles := permittest.New().Roles
	allowed := permittest.Allows(
		roles[request.User.Key], request.User.Key, request.Action, request.Resource)
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]bool{"allow": allowed})
}

// newSDKServer runs the API with the real SDK client, pointed at a stub PDP.
func newSDKServer(t *testing.T) (*httptest.Server, *stubPDP) {
	t.Helper()
	pdp := &stubPDP{}
	pdpServer := httptest.NewServer(pdp)
	t.Cleanup(pdpServer.Close)

	client, err := permitclient.New(config.Settings{
		APIKey: "test-key-not-a-secret",
		APIURL: "http://127.0.0.1:1",
		PDPURL: pdpServer.URL,
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = client.Close() })
	blogs := blog.NewStore()
	for _, seed := range demo.Blogs {
		blogs.Create(seed.Title, seed.Author)
	}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	api := httptest.NewServer(server.New(client, blogs, log))
	t.Cleanup(api.Close)
	return api, pdp
}

func call(t *testing.T, api *httptest.Server, method, path, user, body string) int {
	t.Helper()
	request, err := http.NewRequest(method, api.URL+path, strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	request.Header.Set(server.UserHeader, user)
	response, err := api.Client().Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	return response.StatusCode
}

func TestSDKSendsTheDeleteCheckWithTheBlogsAuthor(t *testing.T) {
	api, pdp := newSDKServer(t)
	code := call(t, api, http.MethodDelete, "/blogs/1", editor, "")
	if code != http.StatusForbidden {
		t.Errorf("editor deleting the owner's blog = %d, want 403", code)
	}
	code = call(t, api, http.MethodDelete, "/blogs/2", editor, "")
	if code != http.StatusNoContent {
		t.Errorf("editor deleting its own blog = %d, want 204", code)
	}

	pdp.mu.Lock()
	defer pdp.mu.Unlock()
	if len(pdp.requests) != 2 {
		t.Fatalf("PDP got %d requests, want 2", len(pdp.requests))
	}
	sent := pdp.requests[1]
	if sent.User.Key != editor || sent.Action != "delete" || sent.Resource.Type != "blog" ||
		sent.Resource.Key != "2" || sent.Resource.Tenant != demo.Tenant ||
		sent.Resource.Attributes["author"] != editor {
		t.Errorf("PDP request = %+v, want editor delete blog 2 by editor in default", sent)
	}
}

func TestSDKAnswersEachPersona(t *testing.T) {
	api, _ := newSDKServer(t)
	cases := []struct {
		user, method, path, body string
		want                     int
	}{
		{viewer, http.MethodGet, "/blogs", "", http.StatusOK},
		{viewer, http.MethodPost, "/blogs", `{"title": "x"}`, http.StatusForbidden},
		{editor, http.MethodPost, "/blogs", `{"title": "x"}`, http.StatusCreated},
		{owner, http.MethodDelete, "/blogs/2", "", http.StatusNoContent},
	}
	for _, c := range cases {
		if code := call(t, api, c.method, c.path, c.user, c.body); code != c.want {
			t.Errorf("%s %s as %s = %d, want %d", c.method, c.path, c.user, code, c.want)
		}
	}
}

func TestSDKPDPFailureAnswers503(t *testing.T) {
	api, pdp := newSDKServer(t)
	pdp.mu.Lock()
	pdp.failStatus = http.StatusInternalServerError
	pdp.mu.Unlock()
	code := call(t, api, http.MethodGet, "/blogs", owner, "")
	if code != http.StatusServiceUnavailable {
		t.Errorf("GET /blogs with a failing PDP = %d, want 503", code)
	}
}
