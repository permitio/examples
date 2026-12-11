//go:build e2e

// Package e2e_test runs the README's walkthrough against a running stack: the app, its PDP and a
// Permit environment that setup has prepared. Start the stack with `docker compose up --build`,
// then run `E2E_APP_URL=http://localhost:8080 go test -tags e2e ./e2e`.
//
// The tests create the blogs and users they need, so they pass on a fresh app and on one that
// earlier runs have used.
package e2e_test

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"
)

const (
	owner  = "owner@example.com"
	editor = "editor@example.com"
	viewer = "viewer@example.com"
)

// pdpSyncTimeout is how long a user who just signed up may take to reach the PDP.
const pdpSyncTimeout = 60 * time.Second

type response struct {
	status int
	body   []byte
}

func appURL(t *testing.T) string {
	t.Helper()
	url := strings.TrimRight(os.Getenv("E2E_APP_URL"), "/")
	if url == "" {
		t.Fatal("set E2E_APP_URL to the app's URL, for example http://localhost:8080")
	}
	return url
}

func call(t *testing.T, method, path, user, body string) response {
	t.Helper()
	request, err := http.NewRequestWithContext(
		t.Context(), method, appURL(t)+path, strings.NewReader(body))
	if err != nil {
		t.Fatalf("building %s %s: %v", method, path, err)
	}
	if user != "" {
		request.Header.Set("X-User", user)
	}
	if body != "" {
		request.Header.Set("Content-Type", "application/json")
	}
	client := &http.Client{Timeout: 10 * time.Second}
	reply, err := client.Do(request)
	if err != nil {
		t.Fatalf("%s %s as %q: %v", method, path, user, err)
	}
	defer reply.Body.Close()
	content, err := io.ReadAll(reply.Body)
	if err != nil {
		t.Fatalf("reading the answer to %s %s: %v", method, path, err)
	}
	return response{status: reply.StatusCode, body: content}
}

func expect(t *testing.T, method, path, user, body string, want int) response {
	t.Helper()
	got := call(t, method, path, user, body)
	if got.status != want {
		t.Fatalf("%s %s as %q: status %d, want %d; body %s",
			method, path, user, got.status, want, bytes.TrimSpace(got.body))
	}
	return got
}

type blog struct {
	ID     string `json:"id"`
	Title  string `json:"title"`
	Author string `json:"author"`
}

func createBlog(t *testing.T, user string) blog {
	t.Helper()
	title := fmt.Sprintf(`{"title": "e2e by %s at %d"}`, user, time.Now().UnixNano())
	created := expect(t, http.MethodPost, "/blogs", user, title, http.StatusCreated)
	var result blog
	if err := json.Unmarshal(created.body, &result); err != nil {
		t.Fatalf("POST /blogs answered %q, not a blog: %v", created.body, err)
	}
	if result.Author != user {
		t.Fatalf("blog %s has author %q, want %q", result.ID, result.Author, user)
	}
	return result
}

// waitForStatus repeats a call until it answers want: the PDP gets Permit's changes a few seconds
// after they are written.
func waitForStatus(t *testing.T, method, path, user, body string, want int) {
	t.Helper()
	deadline := time.Now().Add(pdpSyncTimeout)
	for {
		got := call(t, method, path, user, body)
		if got.status == want {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("%s %s as %q still answers %d after %s, want %d; body %s",
				method, path, user, got.status, pdpSyncTimeout, want, bytes.TrimSpace(got.body))
		}
		time.Sleep(time.Second)
	}
}

func TestHomeAndErrors(t *testing.T) {
	home := expect(t, http.MethodGet, "/", "", "", http.StatusOK)
	if !strings.Contains(string(home.body), "DELETE /blogs/{id}") {
		t.Errorf("GET / doesn't list the routes: %s", home.body)
	}
	expect(t, http.MethodGet, "/blogs", "", "", http.StatusUnauthorized)
	expect(t, http.MethodGet, "/blogs", "nobody@example.com", "", http.StatusForbidden)
	expect(t, http.MethodDelete, "/blogs/does-not-exist", owner, "", http.StatusNotFound)
	expect(t, http.MethodPut, "/blogs", owner, "", http.StatusMethodNotAllowed)
	expect(t, http.MethodGet, "/nothing-here", owner, "", http.StatusNotFound)
	expect(t, http.MethodPost, "/blogs", editor, `{"title": `, http.StatusBadRequest)
}

func TestEveryRoleMayRead(t *testing.T) {
	for _, user := range []string{owner, editor, viewer} {
		listed := expect(t, http.MethodGet, "/blogs", user, "", http.StatusOK)
		var blogs []blog
		if err := json.Unmarshal(listed.body, &blogs); err != nil {
			t.Fatalf("GET /blogs as %s answered %q, not a list of blogs: %v", user, listed.body, err)
		}
	}
}

func TestWriteIsForOwnersAndEditors(t *testing.T) {
	expect(t, http.MethodPost, "/blogs", viewer, `{"title": "denied"}`, http.StatusForbidden)
	createBlog(t, owner)
	createBlog(t, editor)
}

func TestDelete(t *testing.T) {
	ownersBlog := createBlog(t, owner)
	editorsBlog := createBlog(t, editor)

	// RBAC: a viewer may delete nothing.
	expect(t, http.MethodDelete, "/blogs/"+editorsBlog.ID, viewer, "", http.StatusForbidden)
	// ABAC: an editor may delete the blogs it wrote, and no other.
	expect(t, http.MethodDelete, "/blogs/"+ownersBlog.ID, editor, "", http.StatusForbidden)
	expect(t, http.MethodDelete, "/blogs/"+editorsBlog.ID, editor, "", http.StatusNoContent)
	// RBAC: an owner may delete any blog.
	otherEditorsBlog := createBlog(t, editor)
	expect(t, http.MethodDelete, "/blogs/"+otherEditorsBlog.ID, owner, "", http.StatusNoContent)
	expect(t, http.MethodDelete, "/blogs/"+ownersBlog.ID, owner, "", http.StatusNoContent)
	expect(t, http.MethodDelete, "/blogs/"+ownersBlog.ID, owner, "", http.StatusNotFound)
}

func TestSignup(t *testing.T) {
	run := time.Now().UnixNano()
	newEditor := fmt.Sprintf("e2e-editor-%d@example.com", run)
	newUser := fmt.Sprintf("e2e-no-role-%d@example.com", run)

	expect(t, http.MethodPost, "/signup", "", `{"key": "x@example.com", "role": "admin"}`,
		http.StatusBadRequest)
	expect(t, http.MethodPost, "/signup", "", `{"role": "editor"}`, http.StatusBadRequest)

	// The user without a role signs up first. The PDP applies Permit's changes in order, so once
	// it knows the editor who signs up next, it knows this user too, and its 403 comes from the
	// policy rather than from a user it hasn't synced yet.
	expect(t, http.MethodPost, "/signup", "", fmt.Sprintf(`{"key": %q}`, newUser),
		http.StatusCreated)

	signup := fmt.Sprintf(`{"key": %q, "role": "editor"}`, newEditor)
	expect(t, http.MethodPost, "/signup", "", signup, http.StatusCreated)
	expect(t, http.MethodPost, "/signup", "", signup, http.StatusCreated)
	waitForStatus(t, http.MethodPost, "/blogs", newEditor, `{"title": "by a new editor"}`,
		http.StatusCreated)

	expect(t, http.MethodGet, "/blogs", newUser, "", http.StatusForbidden)
}
