// Command setup applies terraform/main.tf to the Permit environment of PERMIT_API_KEY, creates the
// demo users with their roles, and waits until the PDP answers as the policy says. Safe to rerun.
package main

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"goquickstart/internal/config"
	"goquickstart/internal/permitclient"
	"goquickstart/internal/setup"
)

func main() {
	log := slog.New(slog.NewTextHandler(os.Stdout, nil))
	if err := run(log); err != nil {
		log.Error("Setup failed", "error", err)
		os.Exit(1)
	}
}

func run(log *slog.Logger) error {
	settings, err := config.Load(".env", os.LookupEnv)
	if err != nil {
		return err
	}
	client, err := permitclient.New(settings)
	if err != nil {
		return err
	}
	defer client.Close()
	terraformDir := envOr("TERRAFORM_DIR", "terraform")
	statePath, err := filepath.Abs(
		envOr("TERRAFORM_STATE_PATH", filepath.Join(terraformDir, "terraform.tfstate")))
	if err != nil {
		return fmt.Errorf("resolving the Terraform state path: %w", err)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	return setup.Run(ctx, setup.Options{
		Settings:     settings,
		Permit:       client,
		TerraformDir: terraformDir,
		StatePath:    statePath,
		Run:          runCommand,
		Log:          log,
		PDPTimeout:   90 * time.Second,
		PDPInterval:  2 * time.Second,
	})
}

func runCommand(ctx context.Context, args, env []string) error {
	command := exec.CommandContext(ctx, args[0], args[1:]...)
	command.Env = env
	command.Stdout = os.Stdout
	command.Stderr = os.Stderr
	return command.Run()
}

func envOr(name, fallback string) string {
	if value := os.Getenv(name); value != "" {
		return value
	}
	return fallback
}
