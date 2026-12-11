// Package server is the blog API. Every blog route asks Permit's PDP before it does anything.
package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strings"

	"github.com/permitio/permit-golang/pkg/enforcement"
	"github.com/permitio/permit-golang/pkg/models"

	"goquickstart/internal/blog"
	"goquickstart/internal/demo"
	"goquickstart/internal/permitclient"
)

// UserHeader names the request header that carries the user's key. It stands in for sign-in: a
// real app takes the key from its session or token, never from a header the caller sets.
const UserHeader = "X-User"

// The resource type and actions that terraform/main.tf creates.
const (
	resourceType = "blog"
	actionRead   = "read"
	actionWrite  = "write"
	actionDelete = "delete"
)

// maxBodyBytes caps a request body; the API only takes a key, a role or a title.
const maxBodyBytes = 64 << 10

// Permit is the part of the Permit SDK the API calls. permitclient.Client implements it; the
// tests use a fake.
type Permit interface {
	Check(
		user enforcement.User, action enforcement.Action, resource enforcement.Resource,
	) (bool, error)
	SyncUser(ctx context.Context, user models.UserCreate) (*models.UserRead, error)
	AssignRole(ctx context.Context, userKey, roleKey, tenantKey string) error
}

type api struct {
	permit Permit
	blogs  *blog.Store
	log    *slog.Logger
}

// New returns the API's handler.
func New(permit Permit, blogs *blog.Store, log *slog.Logger) http.Handler {
	a := &api{permit: permit, blogs: blogs, log: log}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /{$}", a.home)
	mux.HandleFunc("POST /signup", a.signup)
	mux.HandleFunc("GET /blogs", a.listBlogs)
	mux.HandleFunc("POST /blogs", a.createBlog)
	mux.HandleFunc("DELETE /blogs/{id}", a.deleteBlog)
	return mux
}

const homeText = `Permit.io Go quickstart: a blog API.

Send the user's key in the X-User header, for example X-User: editor@example.com.

  POST   /signup        {"key": "...", "role": "owner|editor|viewer"}  create a user in Permit
  GET    /blogs                                                    list the blogs (read)
  POST   /blogs         {"title": "..."}                           create a blog (write)
  DELETE /blogs/{id}                                               delete a blog (delete)
`

func (a *api) home(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	_, _ = io.WriteString(w, homeText)
}

type signupRequest struct {
	Key  string `json:"key"`
	Role string `json:"role"`
}

// signup creates the user in Permit (or updates it, when it exists) and, when the body names a
// role, assigns it in the default tenant. Picking your own role is a shortcut for the demo; a real
// app assigns roles another way.
func (a *api) signup(w http.ResponseWriter, r *http.Request) {
	var body signupRequest
	if !decodeBody(w, r, &body) {
		return
	}
	body.Key = strings.TrimSpace(body.Key)
	if body.Key == "" {
		writeError(w, http.StatusBadRequest, `"key" is required`)
		return
	}
	if body.Role != "" && !demo.IsRole(body.Role) {
		writeError(w, http.StatusBadRequest, fmt.Sprintf(
			`"role" must be one of %s, or left out`, strings.Join(demo.Roles, ", ")))
		return
	}

	ctx := r.Context()
	if _, err := a.permit.SyncUser(ctx, *models.NewUserCreate(body.Key)); err != nil {
		a.permitWriteFailed(w, "syncing the user", err)
		return
	}
	if body.Role != "" {
		err := a.permit.AssignRole(ctx, body.Key, body.Role, demo.Tenant)
		if err != nil && !permitclient.IsAlreadyExists(err) {
			a.permitWriteFailed(w, "assigning the role", err)
			return
		}
	}
	writeJSON(w, http.StatusCreated, body)
}

func (a *api) listBlogs(w http.ResponseWriter, r *http.Request) {
	user, ok := requireUser(w, r)
	if !ok {
		return
	}
	resource := enforcement.ResourceBuilder(resourceType).WithTenant(demo.Tenant).Build()
	if !a.authorize(w, user, actionRead, resource) {
		return
	}
	writeJSON(w, http.StatusOK, a.blogs.List())
}

type createBlogRequest struct {
	Title string `json:"title"`
}

func (a *api) createBlog(w http.ResponseWriter, r *http.Request) {
	user, ok := requireUser(w, r)
	if !ok {
		return
	}
	var body createBlogRequest
	if !decodeBody(w, r, &body) {
		return
	}
	body.Title = strings.TrimSpace(body.Title)
	if body.Title == "" {
		writeError(w, http.StatusBadRequest, `"title" is required`)
		return
	}
	resource := enforcement.ResourceBuilder(resourceType).WithTenant(demo.Tenant).Build()
	if !a.authorize(w, user, actionWrite, resource) {
		return
	}
	writeJSON(w, http.StatusCreated, a.blogs.Create(body.Title, user))
}

// deleteBlog sends the blog's author with the check. The PDP allows the delete when the user's
// role allows it (RBAC: owner), or when the user is an editor and the author is the user (ABAC:
// the own_blogs resource set in terraform/main.tf).
func (a *api) deleteBlog(w http.ResponseWriter, r *http.Request) {
	user, ok := requireUser(w, r)
	if !ok {
		return
	}
	id := r.PathValue("id")
	found, exists := a.blogs.Get(id)
	if !exists {
		writeError(w, http.StatusNotFound, fmt.Sprintf("There is no blog %q", id))
		return
	}
	resource := enforcement.ResourceBuilder(resourceType).
		WithKey(found.ID).
		WithTenant(demo.Tenant).
		WithAttributes(map[string]any{"author": found.Author}).
		Build()
	if !a.authorize(w, user, actionDelete, resource) {
		return
	}
	a.blogs.Delete(id)
	w.WriteHeader(http.StatusNoContent)
}

// authorize asks the PDP whether user may do action on resource. When the answer is no, or the
// PDP doesn't answer, it writes the response and returns false.
func (a *api) authorize(
	w http.ResponseWriter, user, action string, resource enforcement.Resource,
) bool {
	permitted, err := a.permit.Check(
		enforcement.UserBuilder(user).Build(), enforcement.Action(action), resource)
	if err != nil {
		a.log.Error("permission check failed",
			"user", user, "action", action, "resource", resource.Type, "error", err)
		writeError(w, http.StatusServiceUnavailable,
			"The permission check failed: the PDP did not answer. Is it running at PERMIT_PDP_URL?")
		return false
	}
	if !permitted {
		writeError(w, http.StatusForbidden,
			fmt.Sprintf("Permit denied %s the action %q on %s", user, action, describe(resource)))
		return false
	}
	return true
}

func (a *api) permitWriteFailed(w http.ResponseWriter, operation string, err error) {
	a.log.Error("Permit API call failed", "operation", operation, "error", err)
	writeError(w, http.StatusBadGateway, fmt.Sprintf(
		"Permit's API failed while %s. Check PERMIT_API_KEY and PERMIT_API_URL.", operation))
}

func describe(resource enforcement.Resource) string {
	if resource.Key == "" {
		return "blogs"
	}
	return "blog " + resource.Key
}

func requireUser(w http.ResponseWriter, r *http.Request) (string, bool) {
	user := strings.TrimSpace(r.Header.Get(UserHeader))
	if user == "" {
		writeError(w, http.StatusUnauthorized,
			"Send the user's key in the "+UserHeader+" header, for example editor@example.com")
		return "", false
	}
	return user, true
}

func decodeBody(w http.ResponseWriter, r *http.Request, target any) bool {
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBodyBytes))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(target); err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			writeError(w, http.StatusRequestEntityTooLarge, "The request body is too large")
			return false
		}
		writeError(w, http.StatusBadRequest, "The request body is not valid JSON: "+err.Error())
		return false
	}
	return true
}

type errorBody struct {
	Error string `json:"error"`
}

func writeError(w http.ResponseWriter, status int, message string) {
	writeJSON(w, status, errorBody{Error: message})
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}
