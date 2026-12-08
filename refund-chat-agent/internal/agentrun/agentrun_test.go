package agentrun

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"refundagent/internal/claims"
	"refundagent/internal/permitpdp"
	"refundagent/internal/scenario"
)

// fakeClaudeEnv makes the test binary act as Claude Code: see TestMain.
const fakeClaudeEnv = "AGENTRUN_FAKE_CLAUDE"

func TestMain(m *testing.M) {
	if os.Getenv(fakeClaudeEnv) == "1" {
		os.Exit(fakeClaude())
	}
	os.Exit(m.Run())
}

// fakeClaude answers each stream-json user message on stdin with one turn: a claims tool call, its
// answer, and a result that echoes the message, the working folder and what the environment carries.
func fakeClaude() int {
	out := json.NewEncoder(os.Stdout)
	_ = out.Encode(map[string]any{"type": "system", "subtype": "init", "mcp_servers": []map[string]string{{"name": "claims", "status": "connected"}}})
	wd, _ := os.Getwd()
	sc := bufio.NewScanner(os.Stdin)
	for n := 1; sc.Scan(); n++ {
		var msg struct {
			Type    string `json:"type"`
			Message struct {
				Role    string `json:"role"`
				Content string `json:"content"`
			} `json:"message"`
		}
		if err := json.Unmarshal(sc.Bytes(), &msg); err != nil || msg.Type != "user" || msg.Message.Role != "user" {
			_, _ = fmt.Fprintf(os.Stderr, "fake claude: not a user message: %s\n", sc.Text())
			return 3
		}
		id := fmt.Sprintf("toolu_%d", n)
		_ = out.Encode(map[string]any{"type": "assistant", "message": map[string]any{"content": []map[string]any{
			{"type": "tool_use", "id": id, "name": "mcp__claims__get_claim", "input": map[string]any{"claim_id": "C-1042"}}}}})
		_ = out.Encode(map[string]any{"type": "user", "message": map[string]any{"content": []map[string]any{
			{"type": "tool_result", "tool_use_id": id, "content": `{"claim_id":"C-1042"}`}}}})
		env := fmt.Sprintf("timeout=%s permit=%t", os.Getenv("MCP_TOOL_TIMEOUT"), os.Getenv("PERMIT_API_KEY") != "")
		_ = out.Encode(map[string]any{"type": "result", "is_error": false,
			"result": fmt.Sprintf("got %q in %s; %s; args %s", msg.Message.Content, filepath.Base(wd), env, strings.Join(os.Args[1:], " "))})
	}
	return 0
}

func TestASessionRunsTurnsAgainstAFakeClaude(t *testing.T) {
	t.Setenv(fakeClaudeEnv, "1")
	t.Setenv("PERMIT_API_KEY", "permit-key-not-for-the-agent")
	self, err := os.Executable()
	require.NoError(t, err)
	dir := filepath.Join(t.TempDir(), "claims-agent")
	require.NoError(t, os.Mkdir(dir, 0o700))

	s, err := Claude{Command: self, Dir: dir}.Start(context.Background())
	require.NoError(t, err)
	r := s.Reader()
	for _, text := range []string{"first", "second"} {
		require.NoError(t, s.Send(text))
		turn, err := r.Turn()
		require.NoError(t, err)
		require.Len(t, turn.Calls, 1)
		require.Equal(t, "get_claim", turn.Calls[0].Tool)
		require.Equal(t, scenario.KindOK, scenario.Classify(turn.Calls[0]))
		require.Contains(t, turn.Text, fmt.Sprintf("got %q in claims-agent", text))
		require.Contains(t, turn.Text, "timeout=360000 permit=false")
		require.Contains(t, turn.Text, "args -p --input-format stream-json --output-format stream-json --verbose --strict-mcp-config --mcp-config .mcp.json --tools  --setting-sources project --allowedTools mcp__claims")
	}
	require.Equal(t, "connected", r.Servers()[scenario.Server])
	require.NoError(t, s.Close())
}

// The agent runs Claude Code headless, with the claims server's tools only, without the user's settings
// and the example's secrets.
func TestCommand(t *testing.T) {
	t.Setenv("PERMIT_API_KEY", "permit-key-not-for-the-agent")
	t.Setenv("PERMIT_ANYTHING", "x")
	t.Setenv("PDP_API_KEY", "x")
	t.Setenv("MCP_TOOL_TIMEOUT", "1")
	cmd := Claude{Command: "claude", Dir: "/repo/claims-agent"}.Cmd(context.Background())
	require.Equal(t, "/repo/claims-agent", cmd.Dir)
	require.Equal(t, []string{"claude", "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
		"--strict-mcp-config", "--mcp-config", ".mcp.json", "--tools", "", "--setting-sources", "project", "--allowedTools", "mcp__claims"}, cmd.Args)
	var timeouts []string
	for _, kv := range cmd.Env {
		k, _, _ := strings.Cut(kv, "=")
		require.False(t, strings.HasPrefix(k, "PERMIT_") || strings.HasPrefix(k, "PDP_"), k)
		if strings.HasPrefix(kv, "MCP_TOOL_TIMEOUT=") {
			timeouts = append(timeouts, kv)
		}
	}
	require.Equal(t, []string{"MCP_TOOL_TIMEOUT=360000"}, timeouts)
	require.Positive(t, cmd.WaitDelay, "an orphan holding the output must not hang Wait")
}

type allowAll struct{}

func (allowAll) Ask(context.Context, permitpdp.Question) (bool, error) { return true, nil }

const token = "claims-admin-token-for-tests-0123456789"

func TestAdminResetsAndReadsTheLog(t *testing.T) {
	t.Parallel()
	svc, err := claims.New(claims.DefaultSeed(), claims.Options{PDP: allowAll{}, AgentUser: "claims-agent"})
	require.NoError(t, err)
	srv := httptest.NewServer(claims.AdminHandler(svc, token))
	t.Cleanup(srv.Close)
	ctx := context.Background()
	svc.IssueRefund(ctx, claims.Caller{Human: "human|t", Tenant: "acme-support"}, claims.RefundArgs{ClaimID: "C-1042", AmountUSD: 40, Region: "US"})

	a := Admin{URL: srv.URL + "/", Token: token}
	refunds, err := a.Refunds(ctx)
	require.NoError(t, err)
	require.Len(t, refunds, 1)
	require.Equal(t, 40, refunds[0].AmountUSD)
	decisions, err := a.Decisions(ctx)
	require.NoError(t, err)
	require.Len(t, decisions, 1)
	require.Equal(t, "allow", decisions[0].Decision)
	require.Equal(t, "C-1042", decisions[0].ClaimID)
	require.NoError(t, a.Reset(ctx))
	refunds, err = a.Refunds(ctx)
	require.NoError(t, err)
	require.Empty(t, refunds)
	decisions, err = a.Decisions(ctx)
	require.NoError(t, err)
	require.Empty(t, decisions)

	_, err = Admin{URL: srv.URL, Token: "wrong"}.Refunds(ctx)
	require.ErrorContains(t, err, fmt.Sprintf("HTTP %d", http.StatusUnauthorized))
}

func TestReadToken(t *testing.T) {
	t.Parallel()
	f := filepath.Join(t.TempDir(), "claims-admin.token")
	require.NoError(t, os.WriteFile(f, []byte(token+"\n"), 0o600))
	got, err := ReadToken(f)
	require.NoError(t, err)
	require.Equal(t, token, got)
	_, err = ReadToken(filepath.Join(t.TempDir(), "missing"))
	require.ErrorContains(t, err, "run make setup first")
}

// The admin token goes only to this machine over plain http.
func TestTheAdminURLMustBeThisMachine(t *testing.T) {
	t.Parallel()
	for raw, ok := range map[string]bool{
		"http://127.0.0.1:8081":   true,
		"http://localhost:8081":   true,
		"http://[::1]:8081":       true,
		"https://claims.example":  true,
		"http://claims.example":   false,
		"http://192.168.1.4:8081": false,
		"127.0.0.1:8081":          false,
	} {
		t.Run(raw, func(t *testing.T) {
			t.Parallel()
			err := CheckAdminURL(raw)
			if ok {
				require.NoError(t, err)
			} else {
				require.ErrorContains(t, err, "--claims-admin")
			}
		})
	}
}
