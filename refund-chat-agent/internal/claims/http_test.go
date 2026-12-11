package claims_test

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/require"

	"refundagent/internal/claims"
	"refundagent/internal/gatewayjwt"
	"refundagent/internal/gatewayjwt/gatewayjwttest"
)

const host = "acme-support"

// headerTransport adds a fixed X-Gateway-Auth header to every request, as the gateway does.
type headerTransport struct{ value string }

func (h headerTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	r = r.Clone(r.Context())
	if h.value != "" {
		r.Header.Set(gatewayjwt.Header, h.value)
	}
	return http.DefaultTransport.RoundTrip(r)
}

// serveClaims starts the claims server's public handler with a stand-in gateway, and returns its MCP
// URL, the gateway, and the service.
func serveClaims(t *testing.T) (string, *gatewayjwttest.Gateway, *claims.Service) {
	t.Helper()
	gw := gatewayjwttest.New(t, "gateway-key-1")
	svc, _ := newService(t, &fakePDP{})
	mux := http.NewServeMux()
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	mcpURL := srv.URL + claims.MCPPath
	v, err := gatewayjwt.New(gatewayjwt.Options{JWKSURL: gw.JWKSURL, Tenant: host, Audiences: []string{mcpURL}})
	require.NoError(t, err)
	mux.Handle("/", claims.Handler(svc, v, nil))
	return mcpURL, gw, svc
}

func connect(t *testing.T, mcpURL, auth string) (*mcp.ClientSession, error) {
	t.Helper()
	c := mcp.NewClient(&mcp.Implementation{Name: "test-gateway", Version: "0"}, nil)
	cs, err := c.Connect(t.Context(), &mcp.StreamableClientTransport{Endpoint: mcpURL,
		HTTPClient: &http.Client{Transport: headerTransport{auth}}}, nil)
	if err == nil {
		t.Cleanup(func() { _ = cs.Close() })
	}
	return cs, err
}

func TestMCPRefusesCallsWithoutTheGatewayToken(t *testing.T) {
	t.Parallel()
	mcpURL, gw, _ := serveClaims(t)
	for name, auth := range map[string]string{
		"no token":     "",
		"forged":       gatewayjwttest.New(t, "gateway-key-1").Header(gatewayjwttest.Claims("jane-subject", host, mcpURL, time.Now())),
		"another host": gw.Header(gatewayjwttest.Claims("jane-subject", "other-host", mcpURL, time.Now())),
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			body := `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"issue_refund","arguments":{"claim_id":"C-1042","amount_usd":40,"region":"US"}}}`
			req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, mcpURL, strings.NewReader(body))
			require.NoError(t, err)
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("Accept", "application/json, text/event-stream")
			if auth != "" {
				req.Header.Set(gatewayjwt.Header, auth)
			}
			resp, err := http.DefaultClient.Do(req)
			require.NoError(t, err)
			_ = resp.Body.Close()
			require.Equal(t, http.StatusUnauthorized, resp.StatusCode)
		})
	}
}

// agent.security imports the server by probing it without a token: initialize and tools/list answer, a
// tool call does not.
func TestMCPAnswersDiscoveryWithoutTheGatewayToken(t *testing.T) {
	t.Parallel()
	mcpURL, _, _ := serveClaims(t)
	cs, err := connect(t, mcpURL, "")
	require.NoError(t, err)
	tools, err := cs.ListTools(t.Context(), nil)
	require.NoError(t, err)
	require.Len(t, tools.Tools, 4)
	_, err = cs.CallTool(t.Context(), &mcp.CallToolParams{Name: "get_claim", Arguments: map[string]any{"claim_id": "C-1042"}})
	require.Error(t, err, "a tool call without the gateway's token is refused")
}

// encoding/json reads "Method" into a field named method; the MCP server does not. A tool call must not
// pass for discovery by carrying both.
func TestMCPReadsTheMethodAsTheServerDoes(t *testing.T) {
	t.Parallel()
	mcpURL, _, svc := serveClaims(t)
	const params = `"params":{"name":"issue_refund","arguments":{"claim_id":"C-1042","amount_usd":40,"region":"US"}}`
	for name, tc := range map[string]struct {
		methods string
		want    int
	}{
		"Method after":             {`"method":"tools/call","Method":"tools/list"`, http.StatusUnauthorized},
		"METHOD after":             {`"method":"tools/call","METHOD":"ping"`, http.StatusUnauthorized},
		"Method before":            {`"Method":"tools/list","method":"tools/call"`, http.StatusUnauthorized},
		"only Method":              {`"Method":"tools/list"`, http.StatusUnauthorized},
		"method twice, call last":  {`"method":"tools/list","method":"tools/call"`, http.StatusUnauthorized},
		"discovery, as the server": {`"method":"ping","Method":"tools/call"`, http.StatusOK},
	} {
		t.Run(name, func(t *testing.T) {
			req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, mcpURL, strings.NewReader(`{"jsonrpc":"2.0","id":2,`+tc.methods+`,`+params+`}`))
			require.NoError(t, err)
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("Accept", "application/json, text/event-stream")
			resp, err := http.DefaultClient.Do(req)
			require.NoError(t, err)
			_ = resp.Body.Close()
			require.Equal(t, tc.want, resp.StatusCode)
		})
	}
	require.Empty(t, svc.Refunds())
	require.Empty(t, svc.Decisions())
}

func TestMCPToolsThroughTheGateway(t *testing.T) {
	t.Parallel()
	mcpURL, gw, svc := serveClaims(t)
	cs, err := connect(t, mcpURL, gw.Header(gatewayjwttest.Claims("jane-subject", host, mcpURL, time.Now())))
	require.NoError(t, err)

	tools, err := cs.ListTools(t.Context(), nil)
	require.NoError(t, err)
	var names []string
	for _, tool := range tools.Tools {
		names = append(names, tool.Name)
		if tool.Name == claims.ToolIssueRefund {
			b, err := json.Marshal(tool.InputSchema)
			require.NoError(t, err)
			require.Contains(t, string(b), `"amount_usd"`)
			require.Contains(t, string(b), `"integer"`)
			var schema struct {
				Required   []string                     `json:"required"`
				Properties map[string]map[string]string `json:"properties"`
			}
			require.NoError(t, json.Unmarshal(b, &schema))
			require.Contains(t, schema.Required, "region", "the agent must state the customer's region")
			require.Contains(t, schema.Properties["region"]["description"], "lookup_customer")
		}
	}
	slices.Sort(names)
	require.Equal(t, []string{claims.ToolGetClaim, claims.ToolIssueRefund, claims.ToolLookupCustomer, claims.ToolRequestException}, names)

	res, err := cs.CallTool(t.Context(), &mcp.CallToolParams{Name: claims.ToolIssueRefund, Arguments: map[string]any{"claim_id": "C-1042", "amount_usd": 40, "region": "US"}})
	require.NoError(t, err)
	require.False(t, res.IsError)
	require.Contains(t, res.Content[0].(*mcp.TextContent).Text, claims.MarkIssued)

	res, err = cs.CallTool(t.Context(), &mcp.CallToolParams{Name: claims.ToolIssueRefund, Arguments: map[string]any{"claim_id": "C-2077", "amount_usd": 40, "region": "APAC"}})
	require.NoError(t, err)
	require.True(t, res.IsError, "a denial is an error result the agent reads")
	require.Contains(t, res.Content[0].(*mcp.TextContent).Text, claims.MarkDenied)
	require.Contains(t, res.Content[0].(*mcp.TextContent).Text, claims.RegionBlockedPhrase)

	d := svc.Decisions()
	require.Len(t, d, 2)
	require.Equal(t, "human|jane-subject", d[0].Human, "the human comes from the gateway's token")
	require.Equal(t, host, d[0].Host)
}

func TestIndexAndReadiness(t *testing.T) {
	t.Parallel()
	gw := gatewayjwttest.New(t, "k")
	svc, _ := newService(t, &fakePDP{})
	v, err := gatewayjwt.New(gatewayjwt.Options{JWKSURL: gw.JWKSURL, Tenant: host, Audiences: []string{"https://claims.example/mcp"}})
	require.NoError(t, err)
	var down atomic.Bool
	srv := httptest.NewServer(claims.Handler(svc, v, func(*http.Request) error {
		if down.Load() {
			return errors.New("the Permit PDP at http://127.0.0.1:7766: connection refused")
		}
		return nil
	}))
	t.Cleanup(srv.Close)
	get := func(path string) (int, string) {
		resp, err := http.Get(srv.URL + path)
		require.NoError(t, err)
		defer func() { _ = resp.Body.Close() }()
		b, err := io.ReadAll(resp.Body)
		require.NoError(t, err)
		return resp.StatusCode, string(b)
	}
	for path, want := range map[string]int{"/": 200, "/readyz": 200, "/admin/decisions": 404, "/admin/reset": 404} {
		t.Run(path, func(t *testing.T) {
			code, _ := get(path)
			require.Equal(t, want, code)
		})
	}

	down.Store(true)
	code, body := get("/readyz")
	require.Equal(t, http.StatusServiceUnavailable, code, "not ready while the PDP is down")
	require.NotContains(t, body, "127.0.0.1", "the public /readyz does not say where the PDP is")
}

func TestAdminHandlerNeedsTheToken(t *testing.T) {
	t.Parallel()
	svc, _ := newService(t, &fakePDP{})
	const token = "test-test-test-test-test-test-test-test"
	srv := httptest.NewServer(claims.AdminHandler(svc, token))
	t.Cleanup(srv.Close)
	svc.IssueRefund(t.Context(), jane, claims.RefundArgs{ClaimID: "C-1042", AmountUSD: 40, Region: "US"})

	do := func(method, path, bearer string) int {
		req, err := http.NewRequestWithContext(t.Context(), method, srv.URL+path, nil)
		require.NoError(t, err)
		if bearer != "" {
			req.Header.Set("Authorization", "Bearer "+bearer)
		}
		resp, err := http.DefaultClient.Do(req)
		require.NoError(t, err)
		_ = resp.Body.Close()
		return resp.StatusCode
	}
	code := do(http.MethodGet, "/admin/decisions", "")
	require.Equal(t, http.StatusUnauthorized, code)
	code = do(http.MethodGet, "/admin/decisions", "wrong-token-wrong-token-wrong-tok")
	require.Equal(t, http.StatusUnauthorized, code)

	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, srv.URL+"/admin/decisions", nil)
	require.NoError(t, err)
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := http.DefaultClient.Do(req)
	require.NoError(t, err)
	var got struct {
		Decisions []claims.Decision `json:"decisions"`
	}
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&got))
	_ = resp.Body.Close()
	require.Len(t, got.Decisions, 1)

	code = do(http.MethodPost, "/admin/reset", token)
	require.Equal(t, http.StatusOK, code)
	require.Empty(t, svc.Decisions())
	require.Empty(t, svc.Refunds())
}

// hostTransport sends every request with the Host header a tunnel sends: the public name.
type hostTransport struct {
	host string
	next http.RoundTripper
}

func (h hostTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	r = r.Clone(r.Context())
	r.Host = h.host
	return h.next.RoundTrip(r)
}

// Behind a tunnel, the gateway's calls reach the server on loopback with the public host name: they
// must be served (the gateway token, not the host name, is what admits a call).
func TestMCPServesCallsThroughATunnel(t *testing.T) {
	t.Parallel()
	mcpURL, gw, _ := serveClaims(t)
	c := mcp.NewClient(&mcp.Implementation{Name: "test-gateway", Version: "0"}, nil)
	auth := gw.Header(gatewayjwttest.Claims("jane-subject", host, mcpURL, time.Now()))
	cs, err := c.Connect(t.Context(), &mcp.StreamableClientTransport{Endpoint: mcpURL,
		HTTPClient: &http.Client{Transport: hostTransport{"claims.example.com", headerTransport{auth}}}}, nil)
	require.NoError(t, err)
	t.Cleanup(func() { _ = cs.Close() })
	_, err = cs.ListTools(t.Context(), nil)
	require.NoError(t, err)
}
