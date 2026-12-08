package settings

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"
)

const good = "PERMIT_API_KEY=key-in-file\nAGENT_SECURITY_HOST=Acme-Support\nPUBLIC_URL=https://claims.example.com/\n"

func loadFrom(t *testing.T, content string, shell map[string]string) (Settings, error) {
	t.Helper()
	path := filepath.Join(t.TempDir(), ".env")
	require.NoError(t, os.WriteFile(path, []byte(content), 0o600))
	return load(path, func(k string) string { return shell[k] })
}

func TestLoad(t *testing.T) {
	t.Parallel()
	s, err := loadFrom(t, good, nil)
	require.NoError(t, err)
	require.Equal(t, Settings{APIKey: "key-in-file", APIURL: "https://api.permit.io", PDPURL: "http://127.0.0.1:7766",
		Host: "acme-support", PublicURL: "https://claims.example.com"}, s)
	require.Equal(t, "https://claims.example.com/mcp", s.Upstream())
	require.Equal(t, "https://acme-support.agent.security/mcp/claims", s.GatewayURL())
	require.Equal(t, "https://acme-support.agent.security/.well-known/gateway-jwks.json", s.JWKSURL())

	s, err = loadFrom(t, good, map[string]string{"PUBLIC_URL": "https://other.example.com/mcp", "PERMIT_API_KEY": "key-in-file"})
	require.NoError(t, err)
	require.Equal(t, "https://other.example.com/mcp", s.Upstream(), "the shell wins, and /mcp is not doubled")
}

func TestLoadSaysWhatToFix(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		file  string
		shell map[string]string
		want  string
	}{
		"no key":                     {"AGENT_SECURITY_HOST=h\n", map[string]string{"PERMIT_API_KEY": "key-in-shell"}, "PERMIT_API_KEY is not set in .env"},
		"another key in the shell":   {good, map[string]string{"PERMIT_API_KEY": "key-in-shell"}, "unset PERMIT_API_KEY"},
		"no host":                    {"PERMIT_API_KEY=k\nPUBLIC_URL=https://claims.example.com\n", nil, "AGENT_SECURITY_HOST"},
		"a URL for a host":           {good, map[string]string{"AGENT_SECURITY_HOST": "https://h.agent.security"}, "AGENT_SECURITY_HOST"},
		"no public URL":              {"PERMIT_API_KEY=k\nAGENT_SECURITY_HOST=h\n", nil, "PUBLIC_URL"},
		"a public URL without https": {good, map[string]string{"PUBLIC_URL": "http://claims.example.com"}, "PUBLIC_URL"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			_, err := loadFrom(t, tc.file, tc.shell)
			require.ErrorContains(t, err, tc.want)
			require.NotContains(t, err.Error(), "key-in")
		})
	}
	_, err := load(filepath.Join(t.TempDir(), ".env"), func(string) string { return "" })
	require.ErrorContains(t, err, "copy .env.example to .env")
}

func TestEnvValue(t *testing.T) {
	t.Parallel()
	for in, want := range map[string]string{
		`abc`: "abc", `"abc"`: "abc", `'abc'`: "abc", `abc # a remark`: "abc", `"a # b"`: "a # b", `a#b`: "a#b", `# only a remark`: "", ``: "",
	} {
		require.Equal(t, want, envValue(in), in)
	}
}

// Setup can run again: it keeps the token a running server uses, and points the agent at the host.
func TestFilesSetupLeaves(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	require.NoError(t, os.Mkdir(filepath.Join(dir, AgentDir), 0o700))
	require.NoError(t, WriteToken(dir))
	first, err := os.ReadFile(filepath.Join(dir, TokenFile))
	require.NoError(t, err)
	require.Greater(t, len(first), 32)
	info, err := os.Stat(filepath.Join(dir, TokenFile))
	require.NoError(t, err)
	require.Equal(t, os.FileMode(0o600), info.Mode().Perm())
	require.NoError(t, WriteToken(dir))
	second, err := os.ReadFile(filepath.Join(dir, TokenFile))
	require.NoError(t, err)
	require.Equal(t, first, second)

	require.NoError(t, Settings{Host: "acme-support"}.WriteAgentConfig(dir))
	b, err := os.ReadFile(filepath.Join(dir, AgentDir, ".mcp.json"))
	require.NoError(t, err)
	require.JSONEq(t, `{"mcpServers":{"claims":{"type":"http","url":"https://acme-support.agent.security/mcp/claims"}}}`, string(b))
}
