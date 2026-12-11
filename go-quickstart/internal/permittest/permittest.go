// Package permittest is a fake of the Permit SDK for the tests. Its decisions follow the policy in
// terraform/main.tf, so the tests read as the demo does.
package permittest

import (
	"context"
	"sync"

	"github.com/permitio/permit-golang/pkg/enforcement"
	"github.com/permitio/permit-golang/pkg/models"

	"goquickstart/internal/demo"
)

// Check is a recorded call to Fake.Check.
type Check struct {
	User     string
	Action   string
	Resource enforcement.Resource
}

// Assignment is a recorded call to Fake.AssignRole.
type Assignment struct {
	User   string
	Role   string
	Tenant string
}

// Fake records every call. Set an error field to make that call fail.
type Fake struct {
	mu sync.Mutex
	// Roles maps a user key to its role in the demo tenant.
	Roles map[string]string

	CheckErr          error
	SyncErr           error
	AssignErr         error
	ResourceExistsErr error
	// PolicyExists is what ResourceExists answers.
	PolicyExists bool

	Checks   []Check
	Synced   []models.UserCreate
	Assigned []Assignment
}

// New returns a fake in which the demo users have their roles.
func New() *Fake {
	roles := map[string]string{}
	for _, user := range demo.Users {
		roles[user.Key] = user.Role
	}
	return &Fake{Roles: roles}
}

// Check records the call and answers as the policy in main.tf does.
func (f *Fake) Check(
	user enforcement.User, action enforcement.Action, resource enforcement.Resource,
) (bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.Checks = append(f.Checks, Check{User: user.Key, Action: string(action), Resource: resource})
	if f.CheckErr != nil {
		return false, f.CheckErr
	}
	if resource.Type != "blog" || resource.Tenant != demo.Tenant {
		return false, nil
	}
	return Allows(f.Roles[user.Key], user.Key, string(action), resource), nil
}

// Allows is the policy in main.tf: owners may do anything; editors may read, write and delete
// the blogs whose author is them (ABAC); viewers may read.
func Allows(role, userKey, action string, resource enforcement.Resource) bool {
	switch role {
	case "owner":
		return action == "read" || action == "write" || action == "delete"
	case "editor":
		if action == "delete" {
			return resource.Attributes["author"] == userKey
		}
		return action == "read" || action == "write"
	case "viewer":
		return action == "read"
	default:
		return false
	}
}

// SyncUser records the user.
func (f *Fake) SyncUser(_ context.Context, user models.UserCreate) (*models.UserRead, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.SyncErr != nil {
		return nil, f.SyncErr
	}
	f.Synced = append(f.Synced, user)
	return &models.UserRead{Key: user.Key}, nil
}

// AssignRole records the assignment and, unless AssignErr is set, gives the user the role.
func (f *Fake) AssignRole(_ context.Context, userKey, roleKey, tenantKey string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.Assigned = append(f.Assigned, Assignment{User: userKey, Role: roleKey, Tenant: tenantKey})
	if f.AssignErr != nil {
		return f.AssignErr
	}
	f.Roles[userKey] = roleKey
	return nil
}

// ResourceExists answers PolicyExists.
func (f *Fake) ResourceExists(_ context.Context, _ string) (bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.PolicyExists, f.ResourceExistsErr
}

// CheckCount returns how many checks were made.
func (f *Fake) CheckCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.Checks)
}
