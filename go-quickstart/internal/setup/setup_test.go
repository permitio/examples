package setup_test

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	permiterrors "github.com/permitio/permit-golang/pkg/errors"

	"goquickstart/internal/config"
	"goquickstart/internal/demo"
	"goquickstart/internal/permittest"
	"goquickstart/internal/setup"
)

var settings = config.Settings{APIKey: "the-key", APIURL: "http://host.docker.internal:8000"}

type recorder struct {
	commands [][]string
	envs     [][]string
	err      error
}

func (r *recorder) run(_ context.Context, args, env []string) error {
	r.commands = append(r.commands, args)
	r.envs = append(r.envs, env)
	return r.err
}

func options(t *testing.T, fake *permittest.Fake, run *recorder) setup.Options {
	t.Helper()
	return setup.Options{
		Settings:     settings,
		Permit:       fake,
		TerraformDir: "terraform",
		StatePath:    filepath.Join(t.TempDir(), "terraform.tfstate"),
		Run:          run.run,
		Log:          slog.New(slog.NewTextHandler(io.Discard, nil)),
		PDPTimeout:   time.Second,
		PDPInterval:  time.Millisecond,
	}
}

func TestTerraformCommands(t *testing.T) {
	got := setup.TerraformCommands("/app/terraform", "/state/terraform.tfstate")
	want := [][]string{
		{
			"terraform", "-chdir=/app/terraform", "init", "-input=false", "-reconfigure",
			"-lockfile=readonly", "-backend-config=path=/state/terraform.tfstate",
		},
		{"terraform", "-chdir=/app/terraform", "apply", "-input=false", "-auto-approve"},
	}
	if !slices.EqualFunc(got, want, slices.Equal) {
		t.Errorf("commands = %q, want %q", got, want)
	}
}

func TestTerraformEnvSetsTheVariablesOverTheBase(t *testing.T) {
	base := []string{"PATH=/bin", "TF_VAR_permit_api_key=stale", "HOME=/home/app"}
	got := setup.TerraformEnv(settings, base)
	want := []string{
		"PATH=/bin", "HOME=/home/app",
		"TF_VAR_permit_api_key=the-key",
		"TF_VAR_permit_api_url=http://host.docker.internal:8000",
	}
	if !slices.Equal(got, want) {
		t.Errorf("env = %q, want %q", got, want)
	}
}

func TestRunOnANewEnvironment(t *testing.T) {
	fake := permittest.New()
	run := &recorder{}
	if err := setup.Run(context.Background(), options(t, fake, run)); err != nil {
		t.Fatal(err)
	}
	if len(run.commands) != 2 || run.commands[0][2] != "init" || run.commands[1][2] != "apply" {
		t.Errorf("terraform commands = %q, want init then apply", run.commands)
	}
	if !slices.Contains(run.envs[1], "TF_VAR_permit_api_key=the-key") {
		t.Error("terraform apply did not get the API key")
	}
	if len(fake.Synced) != len(demo.Users) {
		t.Errorf("synced %d users, want %d", len(fake.Synced), len(demo.Users))
	}
	for i, user := range demo.Users {
		want := permittest.Assignment{User: user.Key, Role: user.Role, Tenant: demo.Tenant}
		if fake.Assigned[i] != want {
			t.Errorf("assignment %d = %+v, want %+v", i, fake.Assigned[i], want)
		}
		if fake.Synced[i].GetEmail() != user.Key {
			t.Errorf("user %s synced without its email", user.Key)
		}
	}
}

func TestRunSkipsTerraformWhenThePolicyExistsWithoutState(t *testing.T) {
	fake := permittest.New()
	fake.PolicyExists = true
	run := &recorder{}
	if err := setup.Run(context.Background(), options(t, fake, run)); err != nil {
		t.Fatal(err)
	}
	if len(run.commands) != 0 {
		t.Errorf("ran %q, want no terraform", run.commands)
	}
}

func TestRunAppliesTerraformWhenThereIsState(t *testing.T) {
	fake := permittest.New()
	fake.PolicyExists = true
	fake.ResourceExistsErr = errors.New("must not be asked")
	run := &recorder{}
	opts := options(t, fake, run)
	if err := os.WriteFile(opts.StatePath, []byte("{}"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := setup.Run(context.Background(), opts); err != nil {
		t.Fatal(err)
	}
	if len(run.commands) != 2 {
		t.Errorf("ran %d terraform commands, want 2", len(run.commands))
	}
}

func TestRunIgnoresRolesTheUsersAlreadyHave(t *testing.T) {
	fake := permittest.New()
	fake.AssignErr = permiterrors.NewPermitConflictError(nil)
	if err := setup.Run(context.Background(), options(t, fake, &recorder{})); err != nil {
		t.Fatal(err)
	}
}

func TestRunFails(t *testing.T) {
	cases := map[string]struct {
		breakIt func(*permittest.Fake, *recorder)
		want    string
	}{
		"policy lookup fails": {
			func(f *permittest.Fake, _ *recorder) { f.ResourceExistsErr = errors.New("401") },
			"asking Permit whether the policy exists",
		},
		"terraform fails": {
			func(_ *permittest.Fake, r *recorder) { r.err = errors.New("exit status 1") },
			"running terraform -chdir=terraform init",
		},
		"user sync fails": {
			func(f *permittest.Fake, _ *recorder) { f.SyncErr = errors.New("500") },
			"syncing the user owner@example.com",
		},
		"role assignment fails": {
			func(f *permittest.Fake, _ *recorder) { f.AssignErr = errors.New("role not found") },
			"assigning owner@example.com the role owner",
		},
		"PDP never answers": {
			func(f *permittest.Fake, _ *recorder) { f.CheckErr = errors.New("connection refused") },
			"the PDP still doesn't answer as expected",
		},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			fake := permittest.New()
			run := &recorder{}
			c.breakIt(fake, run)
			opts := options(t, fake, run)
			opts.PDPTimeout = 20 * time.Millisecond
			err := setup.Run(context.Background(), opts)
			if err == nil || !strings.Contains(err.Error(), c.want) {
				t.Errorf("err = %v, want it to contain %q", err, c.want)
			}
		})
	}
}

func TestExpectationsMatchThePolicy(t *testing.T) {
	roles := permittest.New().Roles
	for _, e := range setup.Expectations() {
		got := permittest.Allows(roles[e.User], e.User, e.Action, e.Resource)
		if got != e.Allowed {
			t.Errorf("%s: the policy says %v", e, got)
		}
	}
}

func TestWaitForPDPWaitsForAPolicyChange(t *testing.T) {
	fake := permittest.New()
	fake.Roles = map[string]string{}
	go func() {
		time.Sleep(20 * time.Millisecond)
		_ = fake.AssignRole(context.Background(), "viewer@example.com", "viewer", demo.Tenant)
	}()
	expected := setup.Expectations()[:2]
	err := setup.WaitForPDP(context.Background(), fake, expected, time.Second, time.Millisecond)
	if err != nil {
		t.Fatal(err)
	}
}

func TestWaitForPDPNamesTheWrongAnswers(t *testing.T) {
	fake := permittest.New()
	fake.Roles["viewer@example.com"] = "editor"
	err := setup.WaitForPDP(
		context.Background(), fake, setup.Expectations(), 10*time.Millisecond, time.Millisecond)
	want := "viewer@example.com write blog: denied"
	if err == nil || !strings.Contains(err.Error(), want) {
		t.Errorf("err = %v, want it to name %q", err, want)
	}
}
