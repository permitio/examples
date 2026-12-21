package claims

import (
	"bytes"
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"refundagent/internal/gatewayjwt"
)

const (
	// Name is what the server calls itself.
	Name = "Example claims server (made-up customers and claims)"
	// MCPPath is where the MCP server answers (streamable HTTP).
	MCPPath = "/mcp"
	// DecisionsPath answers the decision log, on the admin listener only.
	DecisionsPath = "/admin/decisions"
	// ResetPath forgets every refund and decision, on the admin listener only.
	ResetPath = "/admin/reset"

	version        = "0.1.0"
	sessionTimeout = 30 * time.Minute
	// MinAdminToken is the shortest admin token the server takes.
	MinAdminToken = 32
)

// Verifier verifies a gateway token (gatewayjwt.Verifier).
type Verifier interface {
	Verify(ctx context.Context, token string) (gatewayjwt.Claims, error)
}

// Handler is the server's public handler: the MCP server at /mcp, which refuses every tool call without
// a valid X-Gateway-Auth token (only discoveryMethods are answered without one), an index at /, and /readyz, which answers 200 when ready reports no error
// (nil is always ready), else 503. /readyz is public (the tunnel reaches it), so its 503 says only that
// the server is not ready; the reason is logged. It serves no admin route: AdminHandler does, on a
// listener of its own.
func Handler(s *Service, v Verifier, ready func(*http.Request) error) http.Handler {
	srv := s.mcpServer(v)
	// The go-sdk refuses a request that arrives on loopback with another host name (DNS rebinding
	// protection). Behind a tunnel every call of the gateway arrives that way, with the public name. The
	// protection guards servers that ask for no credentials. Here every tool call needs the gateway's
	// signed token, which a rebound web page cannot have; without it, such a page could only list the tools.
	streamable := mcp.NewStreamableHTTPHandler(func(*http.Request) *mcp.Server { return srv },
		&mcp.StreamableHTTPOptions{SessionTimeout: sessionTimeout, DisableLocalhostProtection: true})
	mux := http.NewServeMux()
	mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		_, _ = fmt.Fprintf(w, "%s\n\nMCP server (streamable HTTP): %s, through Permit's MCP gateway only\n", Name, MCPPath)
	})
	mux.HandleFunc("GET /readyz", func(w http.ResponseWriter, r *http.Request) {
		if ready != nil {
			if err := ready(r); err != nil {
				slog.Warn("not ready", "err", err)
				http.Error(w, "not ready: the refund policy's PDP does not answer (the server's log says why)", http.StatusServiceUnavailable)
				return
			}
		}
		_, _ = io.WriteString(w, "ready\n")
	})
	mux.Handle(MCPPath, http.NewCrossOriginProtection().Handler(requireGateway(v, streamable)))
	return mux
}

// requireGateway refuses a request without a valid gateway token before the MCP server sees it, unless
// it is discovery: 401, or 503 when the gateway's keys cannot be fetched.
func requireGateway(v Verifier, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if anonymousDiscovery(r) {
			next.ServeHTTP(w, r)
			return
		}
		if _, err := caller(r.Context(), v, r.Header); err != nil {
			status := http.StatusUnauthorized
			if errors.Is(err, gatewayjwt.ErrUnavailable) {
				status = http.StatusServiceUnavailable
			} else {
				w.Header().Set("WWW-Authenticate", `Bearer realm="claims"`)
			}
			slog.Warn("refused a call that did not come through the gateway", "status", status, "reason", err.Error(), "remote", r.RemoteAddr)
			writeJSON(w, status, map[string]string{"error": err.Error()})
			return
		}
		next.ServeHTTP(w, r)
	})
}

// discoveryMethods are the JSON-RPC methods answered without the gateway's token: agent.security imports
// the server by probing it anonymously, and they reveal only the server's name and its tools' names and
// schemas. Every tool call still needs the token (here and again inside each tool).
var discoveryMethods = map[string]bool{
	"initialize":                true,
	"notifications/initialized": true,
	"ping":                      true,
	"tools/list":                true,
}

// maxDiscoveryBody bounds how much of an unauthenticated request body is read to find its method.
const maxDiscoveryBody = 64 << 10

// anonymousDiscovery reports whether r is a POST of one JSON-RPC message whose method is in
// discoveryMethods and carries no gateway token. It leaves r.Body readable for the next handler. A
// request with a token, a batch, or anything unparsable is not discovery and goes through the token check.
func anonymousDiscovery(r *http.Request) bool {
	if r.Method != http.MethodPost || r.Header.Get(gatewayjwt.Header) != "" {
		return false
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, maxDiscoveryBody+1))
	_ = r.Body.Close()
	r.Body = io.NopCloser(bytes.NewReader(body))
	if err != nil || len(body) > maxDiscoveryBody {
		return false
	}
	// A map, not a struct: encoding/json matches a struct's fields in any case, so "Method" would stand in
	// for the "method" the MCP server reads.
	var msg map[string]json.RawMessage
	var method string
	if json.Unmarshal(body, &msg) != nil || json.Unmarshal(msg["method"], &method) != nil {
		return false
	}
	return discoveryMethods[method]
}

// caller is whom the request is for, from its gateway token.
func caller(ctx context.Context, v Verifier, h http.Header) (Caller, error) {
	token, err := gatewayjwt.Token(h)
	if err != nil {
		return Caller{}, err
	}
	claims, err := v.Verify(ctx, token)
	if err != nil {
		return Caller{}, err
	}
	return Caller{Human: claims.Human(), Tenant: claims.Tenant}, nil
}

// The tools' inputs that are not RefundArgs or ExceptionArgs.
type (
	customerArgs struct {
		CustomerID string `json:"customer_id" jsonschema:"the customer, such as CU-1001"`
	}
	claimArgs struct {
		ClaimID string `json:"claim_id" jsonschema:"the claim, such as C-1042"`
	}
)

// mcpServer is the MCP server with the four tools. Each tool reads the caller from the request's
// gateway token again, so no tool runs for a call the token does not name.
func (s *Service) mcpServer(v Verifier) *mcp.Server {
	srv := mcp.NewServer(&mcp.Implementation{Name: "claims", Title: "Claims (example)", Version: version}, &mcp.ServerOptions{
		Instructions: "Claims tools for a contact center's refund cases (made-up data). Look up the claim and the customer, " +
			"then refund in whole US dollars with issue_refund. A refund over the claims agent's own limit can go to " +
			"request_refund_exception, which waits for a supervisor's approval. Every refund is checked against the refund policy in Permit.",
	})
	readOnly := &mcp.ToolAnnotations{ReadOnlyHint: true, OpenWorldHint: new(bool)}
	writes := &mcp.ToolAnnotations{DestructiveHint: new(bool), OpenWorldHint: new(bool)}
	who := func(ctx context.Context, req *mcp.CallToolRequest) Caller {
		if req.Extra == nil {
			return Caller{}
		}
		c, err := caller(ctx, v, req.Extra.Header)
		if err != nil {
			// requireGateway admitted this request a moment ago; a token that fails now (expired between
			// the two checks, the JWKS gone) gets the tool's refusal, and the reason goes to the log.
			slog.Warn("a tool call's gateway token did not verify again; the call is refused", "tool", req.Params.Name, "reason", err.Error())
			return Caller{}
		}
		return c
	}
	mcp.AddTool(srv, &mcp.Tool{Name: ToolLookupCustomer, Description: "Look up a customer by id: their region, how the contact center verified them " +
		"(otp or voice), and their name, email and phone masked.", Annotations: readOnly},
		func(ctx context.Context, req *mcp.CallToolRequest, in customerArgs) (*mcp.CallToolResult, any, error) {
			return toolResult(s.LookupCustomer(who(ctx, req), in.CustomerID))
		})
	mcp.AddTool(srv, &mcp.Tool{Name: ToolGetClaim, Description: "Read a claim: the customer, what the dispute is about, the disputed charge " +
		"in whole US dollars, and the refunds issued on it so far.", Annotations: readOnly},
		func(ctx context.Context, req *mcp.CallToolRequest, in claimArgs) (*mcp.CallToolResult, any, error) {
			return toolResult(s.GetClaim(who(ctx, req), in.ClaimID))
		})
	mcp.AddTool(srv, &mcp.Tool{Name: ToolIssueRefund, Description: "Refund a customer on a claim, in whole US dollars (amount_usd: 40 means $40). " +
		"Pass the customer's region from the case (region, as lookup_customer gives it). " +
		"The refund policy in Permit decides, by the amount and the customer's region and verification level on record; the answer says why.", Annotations: writes},
		func(ctx context.Context, req *mcp.CallToolRequest, in RefundArgs) (*mcp.CallToolResult, any, error) {
			return toolResult(s.IssueRefund(ctx, who(ctx, req), in))
		})
	mcp.AddTool(srv, &mcp.Tool{Name: ToolRequestException, Description: "Ask for a refund over the claims agent's own limit, as an exception, " +
		"in whole US dollars, with a reason. It waits for a supervisor's approval, then the refund policy in Permit decides; the answer says why.", Annotations: writes},
		func(ctx context.Context, req *mcp.CallToolRequest, in ExceptionArgs) (*mcp.CallToolResult, any, error) {
			return toolResult(s.RequestException(ctx, who(ctx, req), in))
		})
	return srv
}

// toolResult is the MCP answer of a Result: its text, an error result unless it is OK or issued.
func toolResult(r Result) (*mcp.CallToolResult, any, error) {
	return &mcp.CallToolResult{Content: []mcp.Content{&mcp.TextContent{Text: r.Text}}, IsError: r.IsError()}, nil, nil
}

// AdminHandler serves the decision log (GET /admin/decisions) and the reset (POST /admin/reset), each
// with token as a bearer token. The server serves it on a loopback listener of its own, which only this
// machine reaches, and no tunnel publishes.
func AdminHandler(s *Service, token string) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET "+DecisionsPath, func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{"decisions": nonNil(s.Decisions()), "refunds": nonNil(s.Refunds())})
	})
	mux.HandleFunc("POST "+ResetPath, func(w http.ResponseWriter, _ *http.Request) {
		s.Reset()
		slog.Info("reset: every refund and decision forgotten")
		writeJSON(w, http.StatusOK, map[string]any{"reset": true})
	})
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
		if !ok || len(token) < MinAdminToken || subtle.ConstantTimeCompare([]byte(got), []byte(token)) != 1 {
			w.Header().Set("WWW-Authenticate", `Bearer realm="claims-admin"`)
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "the admin routes need the admin token (.admin-token)"})
			return
		}
		mux.ServeHTTP(w, r)
	})
}

// nonNil is s, or an empty slice for nil, so it encodes as [].
func nonNil[T any](s []T) []T {
	if s == nil {
		return []T{}
	}
	return s
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v) // the client is gone if this fails; there is no one to tell
}
