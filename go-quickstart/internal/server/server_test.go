package server_test

import (
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	permiterrors "github.com/permitio/permit-golang/pkg/errors"

	"goquickstart/internal/blog"
	"goquickstart/internal/demo"
	"goquickstart/internal/permittest"
	"goquickstart/internal/server"
)

const (
	owner  = "owner@example.com"
	editor = "editor@example.com"
	viewer = "viewer@example.com"
)

type harness struct {
	permit  *permittest.Fake
	blogs   *blog.Store
	handler http.Handler
}

// newHarness returns the API with the demo blogs: "1" by the owner, "2" by the editor.
func newHarness(t *testing.T) *harness {
	t.Helper()
	fake := permittest.New()
	blogs := blog.NewStore()
	for _, seed := range demo.Blogs {
		blogs.Create(seed.Title, seed.Author)
	}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	return &harness{permit: fake, blogs: blogs, handler: server.New(fake, blogs, log)}
}

func (h *harness) do(t *testing.T, method, path, user, body string) *httptest.ResponseRecorder {
	t.Helper()
	request := httptest.NewRequest(method, path, strings.NewReader(body))
	if user != "" {
		request.Header.Set(server.UserHeader, user)
	}
	recorder := httptest.NewRecorder()
	h.handler.ServeHTTP(recorder, request)
	return recorder
}

func errorMessage(t *testing.T, response *httptest.ResponseRecorder) string {
	t.Helper()
	var body struct {
		Error string `json:"error"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
		t.Fatalf("error body %q is not JSON: %v", response.Body.String(), err)
	}
	return body.Error
}

func TestHomeListsTheRoutes(t *testing.T) {
	h := newHarness(t)
	response := h.do(t, http.MethodGet, "/", "", "")
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", response.Code)
	}
	for _, route := range []string{"POST   /signup", "GET    /blogs", "DELETE /blogs/{id}"} {
		if !strings.Contains(response.Body.String(), route) {
			t.Errorf("home page doesn't list %q", route)
		}
	}
}

func TestUnknownRoutesAndMethods(t *testing.T) {
	h := newHarness(t)
	if code := h.do(t, http.MethodGet, "/nope", owner, "").Code; code != http.StatusNotFound {
		t.Errorf("GET /nope = %d, want 404", code)
	}
	code := h.do(t, http.MethodPut, "/blogs", owner, "").Code
	if code != http.StatusMethodNotAllowed {
		t.Errorf("PUT /blogs = %d, want 405", code)
	}
}

func TestBlogRoutesNeedTheUserHeader(t *testing.T) {
	h := newHarness(t)
	routes := []struct{ method, path, body string }{
		{http.MethodGet, "/blogs", ""},
		{http.MethodPost, "/blogs", `{"title": "x"}`},
		{http.MethodDelete, "/blogs/1", ""},
	}
	for _, route := range routes {
		response := h.do(t, route.method, route.path, "  ", route.body)
		if response.Code != http.StatusUnauthorized {
			t.Errorf("%s %s = %d, want 401", route.method, route.path, response.Code)
		}
	}
	if h.permit.CheckCount() != 0 {
		t.Errorf("made %d checks without a user, want 0", h.permit.CheckCount())
	}
}

func TestListBlogs(t *testing.T) {
	for _, user := range []string{owner, editor, viewer} {
		t.Run(user, func(t *testing.T) {
			h := newHarness(t)
			response := h.do(t, http.MethodGet, "/blogs", user, "")
			if response.Code != http.StatusOK {
				t.Fatalf("status = %d, want 200: %s", response.Code, response.Body)
			}
			var blogs []blog.Blog
			if err := json.Unmarshal(response.Body.Bytes(), &blogs); err != nil {
				t.Fatal(err)
			}
			if len(blogs) != 2 || blogs[1].Author != editor {
				t.Errorf("blogs = %+v, want the two demo blogs", blogs)
			}
			check := h.permit.Checks[0]
			if check.User != user || check.Action != "read" || check.Resource.Type != "blog" ||
				check.Resource.Tenant != demo.Tenant {
				t.Errorf("check = %+v, want %s read blog in the default tenant", check, user)
			}
		})
	}
}

func TestListBlogsDeniedForAUserWithoutARole(t *testing.T) {
	h := newHarness(t)
	response := h.do(t, http.MethodGet, "/blogs", "stranger@example.com", "")
	if response.Code != http.StatusForbidden {
		t.Fatalf("status = %d, want 403", response.Code)
	}
	want := `Permit denied stranger@example.com the action "read" on blogs`
	if got := errorMessage(t, response); got != want {
		t.Errorf("error = %q, want %q", got, want)
	}
}

func TestCreateBlog(t *testing.T) {
	cases := []struct {
		user string
		want int
	}{
		{owner, http.StatusCreated},
		{editor, http.StatusCreated},
		{viewer, http.StatusForbidden},
	}
	for _, c := range cases {
		t.Run(c.user, func(t *testing.T) {
			h := newHarness(t)
			response := h.do(t, http.MethodPost, "/blogs", c.user, `{"title": " Roadmap "}`)
			if response.Code != c.want {
				t.Fatalf("status = %d, want %d: %s", response.Code, c.want, response.Body)
			}
			if c.want != http.StatusCreated {
				if n := len(h.blogs.List()); n != 2 {
					t.Errorf("a denied create left %d blogs, want 2", n)
				}
				return
			}
			var created blog.Blog
			if err := json.Unmarshal(response.Body.Bytes(), &created); err != nil {
				t.Fatal(err)
			}
			want := blog.Blog{ID: "3", Title: "Roadmap", Author: c.user}
			if created != want {
				t.Errorf("created = %+v, want %+v", created, want)
			}
			if h.permit.Checks[0].Action != "write" {
				t.Errorf("checked %q, want write", h.permit.Checks[0].Action)
			}
		})
	}
}

func TestCreateBlogRejectsBadBodiesBeforeChecking(t *testing.T) {
	cases := map[string]struct {
		body string
		want int
	}{
		"no title":      {`{}`, http.StatusBadRequest},
		"blank title":   {`{"title": "  "}`, http.StatusBadRequest},
		"not JSON":      {`title=x`, http.StatusBadRequest},
		"unknown field": {`{"title": "x", "author": "someone"}`, http.StatusBadRequest},
		"too large": {
			`{"title": "` + strings.Repeat("a", 70_000) + `"}`, http.StatusRequestEntityTooLarge,
		},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			h := newHarness(t)
			response := h.do(t, http.MethodPost, "/blogs", editor, c.body)
			if response.Code != c.want {
				t.Errorf("status = %d, want %d", response.Code, c.want)
			}
			if h.permit.CheckCount() != 0 {
				t.Errorf("checked a bad request")
			}
		})
	}
}

func TestDeleteBlog(t *testing.T) {
	cases := []struct {
		name string
		user string
		id   string
		want int
	}{
		{"owner deletes the editor's blog (RBAC)", owner, "2", http.StatusNoContent},
		{"editor deletes its own blog (ABAC)", editor, "2", http.StatusNoContent},
		{"editor may not delete the owner's blog", editor, "1", http.StatusForbidden},
		{"viewer may not delete", viewer, "2", http.StatusForbidden},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			h := newHarness(t)
			author := map[string]string{"1": owner, "2": editor}[c.id]
			response := h.do(t, http.MethodDelete, "/blogs/"+c.id, c.user, "")
			if response.Code != c.want {
				t.Fatalf("status = %d, want %d: %s", response.Code, c.want, response.Body)
			}
			_, stillThere := h.blogs.Get(c.id)
			if stillThere == (c.want == http.StatusNoContent) {
				t.Errorf("blog %s still there = %v after status %d", c.id, stillThere, c.want)
			}
			resource := h.permit.Checks[0].Resource
			if resource.Key != c.id || resource.Tenant != demo.Tenant ||
				resource.Attributes["author"] != author {
				t.Errorf("checked resource %+v, want blog %s by %s", resource, c.id, author)
			}
		})
	}
}

func TestDeleteBlogDeniedMessageNamesTheBlog(t *testing.T) {
	h := newHarness(t)
	response := h.do(t, http.MethodDelete, "/blogs/1", viewer, "")
	want := `Permit denied viewer@example.com the action "delete" on blog 1`
	if got := errorMessage(t, response); got != want {
		t.Errorf("error = %q, want %q", got, want)
	}
}

func TestDeleteMissingBlog(t *testing.T) {
	h := newHarness(t)
	response := h.do(t, http.MethodDelete, "/blogs/99", owner, "")
	if response.Code != http.StatusNotFound {
		t.Fatalf("status = %d, want 404", response.Code)
	}
	if h.permit.CheckCount() != 0 {
		t.Errorf("checked a blog that doesn't exist")
	}
}

func TestPDPErrorAnswers503AndChangesNothing(t *testing.T) {
	routes := []struct{ method, path, body string }{
		{http.MethodGet, "/blogs", ""},
		{http.MethodPost, "/blogs", `{"title": "x"}`},
		{http.MethodDelete, "/blogs/1", ""},
	}
	for _, route := range routes {
		t.Run(route.method, func(t *testing.T) {
			h := newHarness(t)
			h.permit.CheckErr = errors.New("connection refused")
			response := h.do(t, route.method, route.path, owner, route.body)
			if response.Code != http.StatusServiceUnavailable {
				t.Fatalf("status = %d, want 503", response.Code)
			}
			if strings.Contains(response.Body.String(), "connection refused") {
				t.Errorf("the response shows the internal error: %s", response.Body)
			}
			if n := len(h.blogs.List()); n != 2 {
				t.Errorf("%d blogs after a failed check, want 2", n)
			}
		})
	}
}

func TestSignupWithARoleCreatesTheUserAndAssignsTheRole(t *testing.T) {
	h := newHarness(t)
	response := h.do(t, http.MethodPost, "/signup", "",
		`{"key": " new@example.com ", "role": "editor"}`)
	if response.Code != http.StatusCreated {
		t.Fatalf("status = %d, want 201: %s", response.Code, response.Body)
	}
	if len(h.permit.Synced) != 1 || h.permit.Synced[0].Key != "new@example.com" {
		t.Errorf("synced = %+v, want new@example.com", h.permit.Synced)
	}
	want := permittest.Assignment{User: "new@example.com", Role: "editor", Tenant: demo.Tenant}
	if len(h.permit.Assigned) != 1 || h.permit.Assigned[0] != want {
		t.Errorf("assigned = %+v, want %+v", h.permit.Assigned, want)
	}
	create := h.do(t, http.MethodPost, "/blogs", "new@example.com", `{"title": "x"}`)
	if code := create.Code; code != http.StatusCreated {
		t.Errorf("the new editor's create = %d, want 201", code)
	}
}

func TestSignupWithoutARoleOnlyCreatesTheUser(t *testing.T) {
	h := newHarness(t)
	response := h.do(t, http.MethodPost, "/signup", "", `{"key": "new@example.com"}`)
	if response.Code != http.StatusCreated {
		t.Fatalf("status = %d, want 201", response.Code)
	}
	if len(h.permit.Assigned) != 0 {
		t.Errorf("assigned %+v, want no role", h.permit.Assigned)
	}
}

func TestSignupRejectsBadBodies(t *testing.T) {
	cases := map[string]string{
		"no key":       `{"role": "viewer"}`,
		"blank key":    `{"key": " "}`,
		"unknown role": `{"key": "a@example.com", "role": "admin"}`,
		"not JSON":     `nope`,
	}
	for name, body := range cases {
		t.Run(name, func(t *testing.T) {
			h := newHarness(t)
			response := h.do(t, http.MethodPost, "/signup", "", body)
			if response.Code != http.StatusBadRequest {
				t.Errorf("status = %d, want 400", response.Code)
			}
			if len(h.permit.Synced) != 0 {
				t.Errorf("synced a user from a bad request")
			}
		})
	}
}

func TestSignupWhenTheUserAlreadyHasTheRole(t *testing.T) {
	h := newHarness(t)
	h.permit.AssignErr = permiterrors.NewPermitConflictError(nil)
	body := `{"key": "viewer@example.com", "role": "viewer"}`
	response := h.do(t, http.MethodPost, "/signup", "", body)
	if response.Code != http.StatusCreated {
		t.Errorf("status = %d, want 201", response.Code)
	}
}

func TestSignupWhenPermitFails(t *testing.T) {
	cases := map[string]func(*permittest.Fake){
		"sync fails":   func(f *permittest.Fake) { f.SyncErr = errors.New("unauthorized") },
		"assign fails": func(f *permittest.Fake) { f.AssignErr = errors.New("role not found") },
	}
	for name, breakIt := range cases {
		t.Run(name, func(t *testing.T) {
			h := newHarness(t)
			breakIt(h.permit)
			body := `{"key": "a@example.com", "role": "viewer"}`
			response := h.do(t, http.MethodPost, "/signup", "", body)
			if response.Code != http.StatusBadGateway {
				t.Errorf("status = %d, want 502", response.Code)
			}
		})
	}
}
