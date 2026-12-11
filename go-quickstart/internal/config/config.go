// Package config reads the settings the app and the setup share, from the environment and, in dev
// mode, from a .env file in the working directory.
package config

import (
	"bufio"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"strings"
)

// Settings holds what the app and the setup need to reach Permit.
type Settings struct {
	// APIKey is an environment API key from Permit (Settings > API Keys).
	APIKey string
	// APIURL is Permit's API, which the setup and the sign-up route write to.
	APIURL string
	// PDPURL is the policy decision point that answers the permission checks.
	PDPURL string
	// Port is the port the app listens on.
	Port string
}

// ErrMissingAPIKey is returned by Load when no PERMIT_API_KEY is set.
var ErrMissingAPIKey = errors.New("PERMIT_API_KEY is not set: copy .env.example to .env and " +
	"set it to an environment API key from Permit (Settings > API Keys)")

// Load reads the settings from envFile, when it exists, and from lookup (os.LookupEnv). A
// non-empty variable from lookup wins over the same one in the file.
func Load(envFile string, lookup func(string) (string, bool)) (Settings, error) {
	file, err := readEnvFile(envFile)
	if err != nil {
		return Settings{}, err
	}
	get := func(name, fallback string) string {
		if value, ok := lookup(name); ok && value != "" {
			return value
		}
		if value := file[name]; value != "" {
			return value
		}
		return fallback
	}
	settings := Settings{
		APIKey: get("PERMIT_API_KEY", ""),
		APIURL: get("PERMIT_API_URL", "https://api.permit.io"),
		PDPURL: get("PERMIT_PDP_URL", "http://localhost:7766"),
		Port:   get("PORT", "8080"),
	}
	if settings.APIKey == "" {
		return Settings{}, ErrMissingAPIKey
	}
	return settings, nil
}

// readEnvFile parses NAME=value lines. Blank lines and lines starting with # are skipped, and
// quotes around a value are removed. A missing file gives an empty map.
func readEnvFile(path string) (map[string]string, error) {
	values := map[string]string{}
	file, err := os.Open(path)
	if errors.Is(err, fs.ErrNotExist) {
		return values, nil
	}
	if err != nil {
		return nil, fmt.Errorf("opening %s: %w", path, err)
	}
	defer file.Close()

	scanner := bufio.NewScanner(file)
	for lineNumber := 1; scanner.Scan(); lineNumber++ {
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		name, value, found := strings.Cut(line, "=")
		if !found {
			// The line itself is left out of the message: it could be a pasted API key.
			return nil, fmt.Errorf("%s, line %d: expected NAME=value", path, lineNumber)
		}
		values[strings.TrimSpace(name)] = unquote(strings.TrimSpace(value))
	}
	if err := scanner.Err(); err != nil {
		return nil, fmt.Errorf("reading %s: %w", path, err)
	}
	return values, nil
}

func unquote(value string) string {
	for _, quote := range []string{`"`, `'`} {
		if len(value) >= 2 && strings.HasPrefix(value, quote) && strings.HasSuffix(value, quote) {
			return value[1 : len(value)-1]
		}
	}
	return value
}
