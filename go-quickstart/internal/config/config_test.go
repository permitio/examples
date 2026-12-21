package config_test

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"goquickstart/internal/config"
)

func writeEnvFile(t *testing.T, content string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), ".env")
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func lookupFrom(values map[string]string) func(string) (string, bool) {
	return func(name string) (string, bool) {
		value, ok := values[name]
		return value, ok
	}
}

func TestLoadUsesDefaultsWithOnlyTheKey(t *testing.T) {
	missing := filepath.Join(t.TempDir(), ".env")
	settings, err := config.Load(missing, lookupFrom(map[string]string{"PERMIT_API_KEY": "k"}))
	if err != nil {
		t.Fatal(err)
	}
	want := config.Settings{
		APIKey: "k",
		APIURL: "https://api.permit.io",
		PDPURL: "http://localhost:7766",
		Port:   "8080",
	}
	if settings != want {
		t.Errorf("settings = %+v, want %+v", settings, want)
	}
}

func TestLoadReadsTheFileAndTheEnvironmentWins(t *testing.T) {
	path := writeEnvFile(t, strings.Join([]string{
		"# a comment",
		"",
		"PERMIT_API_KEY=from-file",
		`PERMIT_API_URL="http://host.docker.internal:8000"`,
		"PERMIT_PDP_URL='http://localhost:7207'",
		"PORT = 9000",
	}, "\n"))
	env := map[string]string{"PORT": "3207", "PERMIT_PDP_URL": ""}
	settings, err := config.Load(path, lookupFrom(env))
	if err != nil {
		t.Fatal(err)
	}
	want := config.Settings{
		APIKey: "from-file",
		APIURL: "http://host.docker.internal:8000",
		PDPURL: "http://localhost:7207",
		Port:   "3207",
	}
	if settings != want {
		t.Errorf("settings = %+v, want %+v", settings, want)
	}
}

func TestLoadFailsWithoutAKey(t *testing.T) {
	path := writeEnvFile(t, "PERMIT_API_KEY=\n")
	_, err := config.Load(path, lookupFrom(nil))
	if !errors.Is(err, config.ErrMissingAPIKey) {
		t.Errorf("err = %v, want ErrMissingAPIKey", err)
	}
}

func TestLoadRejectsALineWithoutEqualsAndDoesNotEchoIt(t *testing.T) {
	path := writeEnvFile(t, "PORT=1\nsecret-looking-line\n")
	_, err := config.Load(path, lookupFrom(map[string]string{"PERMIT_API_KEY": "k"}))
	if err == nil || !strings.Contains(err.Error(), "line 2") {
		t.Fatalf("err = %v, want a line 2 error", err)
	}
	if strings.Contains(err.Error(), "secret-looking-line") {
		t.Errorf("the error repeats the line: %v", err)
	}
}

func TestLoadFailsWhenTheFileCannotBeRead(t *testing.T) {
	_, err := config.Load(t.TempDir(), lookupFrom(map[string]string{"PERMIT_API_KEY": "k"}))
	if err == nil {
		t.Error("loading a directory as .env succeeded, want an error")
	}
}
