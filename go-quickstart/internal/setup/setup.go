// Package setup puts the example's policy and demo users into a Permit environment, then waits
// until the PDP answers the demo checks as the policy says. Every step is safe to run again.
package setup

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"os"
	"strings"
	"time"

	"github.com/permitio/permit-golang/v2"
	"github.com/permitio/permit-golang/v2/models"

	"goquickstart/internal/config"
	"goquickstart/internal/demo"
)

// Permit is the part of the Permit SDK the setup calls. permitclient.Client implements it.
type Permit interface {
	Check(
		ctx context.Context, user permit.User, action string, resource permit.Resource,
		opts ...permit.CheckOption,
	) (bool, error)
	SyncUser(ctx context.Context, user models.UserCreate) error
	AssignRole(ctx context.Context, userKey, roleKey, tenantKey string) error
	ResourceExists(ctx context.Context, key string) (bool, error)
}

// RunCommand runs a command with the given environment, and fails when it exits non-zero.
type RunCommand func(ctx context.Context, args, env []string) error

// Options holds what Run needs. Every field is required.
type Options struct {
	Settings config.Settings
	Permit   Permit
	// TerraformDir holds main.tf; StatePath is where Terraform keeps its state.
	TerraformDir string
	StatePath    string
	Run          RunCommand
	Log          *slog.Logger
	// PDPTimeout bounds the wait for the PDP; PDPInterval is the pause between tries.
	PDPTimeout  time.Duration
	PDPInterval time.Duration
}

// Run applies the policy, creates the demo users and waits for the PDP.
func Run(ctx context.Context, opts Options) error {
	if err := applyPolicy(ctx, opts); err != nil {
		return err
	}
	opts.Log.Info("Creating the demo users and their roles")
	if err := seedUsers(ctx, opts.Permit); err != nil {
		return err
	}
	opts.Log.Info("Waiting for the PDP to answer as the policy says")
	err := WaitForPDP(ctx, opts.Permit, Expectations(), opts.PDPTimeout, opts.PDPInterval)
	if err != nil {
		return err
	}
	users := make([]string, 0, len(demo.Users))
	for _, user := range demo.Users {
		users = append(users, fmt.Sprintf("%s (%s)", user.Key, user.Role))
	}
	opts.Log.Info("Setup done", "users", strings.Join(users, ", "))
	return nil
}

// applyPolicy runs Terraform on main.tf, unless the policy is already in the environment and there
// is no Terraform state for it: Terraform would then try to create what exists, and fail.
func applyPolicy(ctx context.Context, opts Options) error {
	_, err := os.Stat(opts.StatePath)
	hasState := err == nil
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return fmt.Errorf("reading the Terraform state at %s: %w", opts.StatePath, err)
	}
	if !hasState {
		exists, err := opts.Permit.ResourceExists(ctx, "blog")
		if err != nil {
			return fmt.Errorf("asking Permit whether the policy exists: %w", err)
		}
		if exists {
			opts.Log.Warn("The policy is already in this environment, but there is no Terraform "+
				"state for it. Skipping Terraform. To apply main.tf again, use a new environment.",
				"state", opts.StatePath)
			return nil
		}
	}
	opts.Log.Info("Applying terraform/main.tf")
	env := TerraformEnv(opts.Settings, os.Environ())
	for _, args := range TerraformCommands(opts.TerraformDir, opts.StatePath) {
		if err := opts.Run(ctx, args, env); err != nil {
			return fmt.Errorf("running %s: %w", strings.Join(args[:3], " "), err)
		}
	}
	return nil
}

// TerraformCommands returns the init and apply commands for main.tf in dir, with the state at
// statePath.
func TerraformCommands(dir, statePath string) [][]string {
	chdir := "-chdir=" + dir
	return [][]string{
		{
			"terraform", chdir, "init", "-input=false", "-reconfigure", "-lockfile=readonly",
			"-backend-config=path=" + statePath,
		},
		{"terraform", chdir, "apply", "-input=false", "-auto-approve"},
	}
}

// TerraformEnv returns base with main.tf's variables set from settings. It drops any value of
// those variables already in base, so the settings always win.
func TerraformEnv(settings config.Settings, base []string) []string {
	vars := map[string]string{
		"TF_VAR_permit_api_key": settings.APIKey,
		"TF_VAR_permit_api_url": settings.APIURL,
	}
	env := make([]string, 0, len(base)+len(vars))
	for _, entry := range base {
		name, _, _ := strings.Cut(entry, "=")
		if _, replaced := vars[name]; !replaced {
			env = append(env, entry)
		}
	}
	for _, name := range []string{"TF_VAR_permit_api_key", "TF_VAR_permit_api_url"} {
		env = append(env, name+"="+vars[name])
	}
	return env
}

// seedUsers creates or updates each demo user and assigns its role in the demo tenant.
func seedUsers(ctx context.Context, client Permit) error {
	for _, user := range demo.Users {
		err := client.SyncUser(ctx, models.UserCreate{Key: user.Key, Email: user.Key})
		if err != nil {
			return fmt.Errorf("syncing the user %s: %w", user.Key, err)
		}
		err = client.AssignRole(ctx, user.Key, user.Role, demo.Tenant)
		if err != nil && !errors.Is(err, permit.ErrConflict) {
			return fmt.Errorf("assigning %s the role %s: %w", user.Key, user.Role, err)
		}
	}
	return nil
}

// Expectation is a check and the answer the policy gives it.
type Expectation struct {
	User     string
	Action   string
	Resource permit.Resource
	Allowed  bool
}

func (e Expectation) String() string {
	target := e.Resource.Type
	if author, ok := e.Resource.Attributes["author"]; ok {
		target = fmt.Sprintf("%s by %v", target, author)
	}
	verdict := "denied"
	if e.Allowed {
		verdict = "allowed"
	}
	return fmt.Sprintf("%s %s %s: %s", e.User, e.Action, target, verdict)
}

// Expectations are the demo checks, one for each kind of rule in main.tf, allowed and denied.
func Expectations() []Expectation {
	const owner, editor, viewer = "owner@example.com", "editor@example.com", "viewer@example.com"
	blogs := permit.Resource{Type: "blog", Tenant: demo.Tenant}
	writtenBy := func(author string) permit.Resource {
		return permit.Resource{
			Type:       "blog",
			Tenant:     demo.Tenant,
			Attributes: map[string]any{"author": author},
		}
	}
	return []Expectation{
		{User: viewer, Action: "read", Resource: blogs, Allowed: true},
		{User: viewer, Action: "write", Resource: blogs, Allowed: false},
		{User: editor, Action: "write", Resource: blogs, Allowed: true},
		{User: editor, Action: "delete", Resource: writtenBy(editor), Allowed: true},
		{User: editor, Action: "delete", Resource: writtenBy(owner), Allowed: false},
		{User: owner, Action: "delete", Resource: writtenBy(editor), Allowed: true},
	}
}

// WaitForPDP asks the PDP every check until each gets the expected answer, and fails after
// timeout. The PDP gets a policy change a few seconds after Permit stores it.
func WaitForPDP(
	ctx context.Context, client Permit, expected []Expectation, timeout, interval time.Duration,
) error {
	// A timer, not a deadline on ctx: the SDK's own timeout would not bound a check then, and a PDP
	// that hangs once would use up the whole wait.
	deadline := time.NewTimer(timeout)
	defer deadline.Stop()
	for {
		pending, lastErr := mismatches(ctx, client, expected)
		if len(pending) == 0 {
			return nil
		}
		select {
		case <-ctx.Done():
			return fmt.Errorf("waiting for the PDP: %w", ctx.Err())
		case <-deadline.C:
			message := fmt.Sprintf("after %s the PDP still doesn't answer as expected: %s",
				timeout, strings.Join(pending, "; "))
			if lastErr != nil {
				return fmt.Errorf("%s (last error: %w)", message, lastErr)
			}
			return errors.New(message)
		case <-time.After(interval):
		}
	}
}

func mismatches(
	ctx context.Context, client Permit, expected []Expectation,
) ([]string, error) {
	var pending []string
	var lastErr error
	for _, e := range expected {
		allowed, err := client.Check(ctx, permit.User{Key: e.User}, e.Action, e.Resource)
		if err != nil {
			lastErr = err
			pending = append(pending, e.String()+" (no answer)")
			continue
		}
		if allowed != e.Allowed {
			pending = append(pending, e.String())
		}
	}
	return pending, lastErr
}
