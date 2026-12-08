// Package settings reads .env, and makes the files `make setup` leaves beside it: the claims server's
// admin token and the claims agent's MCP config.
package settings

import (
	"bufio"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"refundagent/internal/permitpdp"
)

const (
	// AgentDir is the claims agent's folder.
	AgentDir = "claims-agent"
	// TokenFile holds the admin token of the claims server, which the chat page and `make verify` read.
	TokenFile = ".admin-token"
	// gatewayDomain is where the gateway serves each host: <host>.agent.security.
	gatewayDomain = ".agent.security"
)

// Settings are the values in .env.
type Settings struct {
	APIKey    permitpdp.Secret // the Permit environment's API key
	APIURL    string
	PDPURL    string
	Host      string // the host's subdomain on agent.security
	PublicURL string // the https URL that reaches the claims server, without a trailing slash
}

// Upstream is the claims server's URL as the gateway calls it.
func (s Settings) Upstream() string { return s.PublicURL + "/mcp" }

// GatewayURL is the gateway in front of the claims server, as the agent calls it.
func (s Settings) GatewayURL() string { return "https://" + s.Host + gatewayDomain + "/mcp/claims" }

// JWKSURL is where the gateway publishes the key it signs its tokens with.
func (s Settings) JWKSURL() string {
	return "https://" + s.Host + gatewayDomain + "/.well-known/gateway-jwks.json"
}

// host is a host's subdomain.
var host = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$`)

// Load reads .env in the working directory. A variable set in the shell wins over .env, except
// PERMIT_API_KEY: a key exported for another environment must not make `make setup` change that one,
// so a different key in the shell is an error.
func Load() (Settings, error) { return load(".env", os.Getenv) }

func load(path string, getenv func(string) string) (Settings, error) {
	file, err := readEnvFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return Settings{}, errors.New("no .env in this folder: copy .env.example to .env and fill it in")
	}
	if err != nil {
		return Settings{}, fmt.Errorf("read %s: %w", path, err)
	}
	key := file["PERMIT_API_KEY"]
	if key == "" {
		return Settings{}, errors.New("PERMIT_API_KEY is not set in .env")
	}
	if shell := getenv("PERMIT_API_KEY"); shell != "" && shell != key {
		return Settings{}, errors.New("PERMIT_API_KEY in your shell differs from the one in .env; only the key in .env is used, so run `unset PERMIT_API_KEY` and try again")
	}
	get := func(name, fallback string) string {
		if v := getenv(name); v != "" {
			return v
		}
		if v := file[name]; v != "" {
			return v
		}
		return fallback
	}
	s := Settings{
		APIKey: permitpdp.Secret(key),
		APIURL: strings.TrimRight(get("PERMIT_API_URL", "https://api.permit.io"), "/"),
		PDPURL: strings.TrimRight(get("PDP_URL", "http://127.0.0.1:7766"), "/"),
		Host:   strings.ToLower(get("AGENT_SECURITY_HOST", "")),
	}
	if err := permitpdp.CheckURL(s.APIURL); err != nil {
		return Settings{}, fmt.Errorf("PERMIT_API_URL: %w", err)
	}
	if err := permitpdp.CheckURL(s.PDPURL); err != nil {
		return Settings{}, fmt.Errorf("PDP_URL: %w", err)
	}
	if !host.MatchString(s.Host) {
		return Settings{}, fmt.Errorf("AGENT_SECURITY_HOST is %q: set it in .env to your host's subdomain, the part before %s", s.Host, gatewayDomain)
	}
	s.PublicURL = strings.TrimSuffix(strings.TrimRight(get("PUBLIC_URL", ""), "/"), "/mcp")
	if u, err := url.Parse(s.PublicURL); err != nil || u.Scheme != "https" || u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return Settings{}, fmt.Errorf("PUBLIC_URL is %q: set it in .env to the https URL of your tunnel to the claims server", s.PublicURL)
	}
	return s, nil
}

// readEnvFile reads NAME=value lines, as Docker Compose does for the PDP.
func readEnvFile(path string) (map[string]string, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	vars := map[string]string{}
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		if name, value, ok := strings.Cut(line, "="); ok {
			vars[strings.TrimSpace(name)] = envValue(strings.TrimSpace(value))
		}
	}
	return vars, sc.Err()
}

// envValue is a value without its quotes or its trailing comment.
func envValue(v string) string {
	if v != "" && (v[0] == '"' || v[0] == '\'') {
		if end := strings.IndexByte(v[1:], v[0]); end >= 0 {
			return v[1 : end+1]
		}
		return v
	}
	if strings.HasPrefix(v, "#") {
		return ""
	}
	if i := strings.Index(v, " #"); i >= 0 {
		v = v[:i]
	}
	return strings.TrimSpace(v)
}

// WriteToken makes the admin token in dir, readable by this user only, unless there is one.
func WriteToken(dir string) error {
	f, err := os.OpenFile(filepath.Join(dir, TokenFile), os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if errors.Is(err, fs.ErrExist) {
		return nil
	}
	if err != nil {
		return err
	}
	_, err = f.WriteString(rand.Text() + rand.Text() + "\n")
	return errors.Join(err, f.Close())
}

// WriteAgentConfig writes the claims agent's .mcp.json in dir: the claims server, through the gateway.
func (s Settings) WriteAgentConfig(dir string) error {
	b, err := json.MarshalIndent(map[string]any{"mcpServers": map[string]any{
		"claims": map[string]string{"type": "http", "url": s.GatewayURL()},
	}}, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(dir, AgentDir, ".mcp.json"), append(b, '\n'), 0o600)
}
