// Package permitpdp asks a Permit PDP whether a user may perform an action on a resource: Permit's
// POST /allowed. The claims MCP server (internal/claims) asks the PDP beside it about
// the refund policy, with attributes (Ask).
//
// The Permit environment's API key goes to the PDP as a Bearer token, over https or to this machine
// only, and never into an error, a log line or a printed value: it is a Secret, which formats as
// "[redacted]".
package permitpdp

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"time"

	"refundagent/internal/loopback"
)

const (
	// DefaultTimeout bounds one question to the PDP unless Client.Timeout says otherwise.
	DefaultTimeout = 3 * time.Second

	maxAnswerBytes = 1 << 20 // the largest PDP answer the client reads
	redacted       = "[redacted]"
)

// ErrNotConfigured means the client has no PDP URL or no API key to ask with.
var ErrNotConfigured = errors.New("the Permit PDP is not configured: it needs a URL and the Permit environment's API key")

// userAgent names the client to the PDP.
const userAgent = "refund-chat-agent/0.1.0"

// StatusError is an answer of the PDP whose status is not 200, such as 401 for a key it refuses. Its
// fields never hold the key.
type StatusError struct {
	URL     string // the PDP's base URL
	Status  int
	Snippet string // the start of the answer
}

func (e *StatusError) Error() string {
	return fmt.Sprintf("the Permit PDP at %s answered HTTP %d: %s", e.URL, e.Status, e.Snippet)
}

// noRedirects sends the questions. It follows no redirect, so the key never reaches a host it was not
// meant for.
var noRedirects = &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

// Secret is an API key. It formats, logs and encodes as "[redacted]", so it cannot leak by accident;
// string(s) is the key.
type Secret string

func (Secret) String() string               { return redacted }
func (Secret) GoString() string             { return `"` + redacted + `"` }
func (Secret) LogValue() slog.Value         { return slog.StringValue(redacted) }
func (Secret) MarshalJSON() ([]byte, error) { return []byte(`"` + redacted + `"`), nil }
func (Secret) MarshalText() ([]byte, error) { return []byte(redacted), nil }

// Scrub replaces the secret in text, in case an answer or an error quotes it.
func (s Secret) Scrub(text string) string {
	if s == "" {
		return text
	}
	return strings.ReplaceAll(text, string(s), redacted)
}

// Resource is a Permit resource instance in a tenant, as the PDP is asked about it.
type Resource struct {
	Type   string `json:"type"`
	Key    string `json:"key"`
	Tenant string `json:"tenant"`
}

// Client asks the PDP at URL, with Key. A nil Client, or one without a URL or a key, asks nothing and
// answers ErrNotConfigured.
type Client struct {
	URL     string        // the PDP's base URL, without a trailing slash
	Key     Secret        // the Permit environment's API key
	Timeout time.Duration // bounds one question; zero means DefaultTimeout
}

// CheckURL accepts a base URL, the PDP's or Permit's API's, that the key may travel to: https, or http to this machine.
func CheckURL(raw string) error {
	u, err := url.Parse(raw)
	if err != nil {
		return fmt.Errorf("URL %q: %w", raw, err)
	}
	switch {
	case u.User != nil:
		return fmt.Errorf("URL %q must not carry credentials", u.Redacted())
	case u.Host == "":
		return fmt.Errorf("URL %q has no host", raw)
	case u.Scheme == "https":
		return nil
	case u.Scheme == "http" && loopback.Host(u.Host):
		return nil
	default:
		return fmt.Errorf("URL %q must be https, or http to 127.0.0.1 or localhost: the API key travels with every call", raw)
	}
}

// Configured reports whether the client has a URL and a key to ask with.
func (c *Client) Configured() bool { return c != nil && c.URL != "" && c.Key != "" }

// String names the PDP and whether it has a key, never the key.
func (c *Client) String() string {
	switch {
	case c == nil || c.URL == "":
		return "Permit PDP (not configured)"
	case c.Key == "":
		return "Permit PDP " + c.URL + " (no API key)"
	default:
		return "Permit PDP " + c.URL + " (API key set)"
	}
}

// allowedRequest is the body of the PDP's POST /allowed.
type allowedRequest struct {
	User     allowedUser     `json:"user"`
	Action   string          `json:"action"`
	Resource allowedResource `json:"resource"`
	Context  map[string]any  `json:"context"`
}

type allowedUser struct {
	Key        string         `json:"key"`
	Attributes map[string]any `json:"attributes,omitempty"`
}

type allowedResource struct {
	Resource
	Attributes map[string]any `json:"attributes,omitempty"`
}

// Question is one check with attributes, for the PDP's attribute-based rules: the user's and the
// resource's, which the PDP takes with those Permit has synced for them.
type Question struct {
	User               string         // the Permit user's key
	UserAttributes     map[string]any // nil sends none
	Action             string
	Resource           Resource
	ResourceAttributes map[string]any // nil sends none
}

// Ask returns the PDP's decision on q, or an error that says why there is none: no configuration, no
// answer within the timeout, an error status (a *StatusError), or an answer without a decision. The
// caller fails closed on an error.
func (c *Client) Ask(ctx context.Context, q Question) (bool, error) {
	if !c.Configured() {
		return false, ErrNotConfigured
	}
	timeout := c.Timeout
	if timeout <= 0 {
		timeout = DefaultTimeout
	}
	caller := ctx
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	body, err := json.Marshal(allowedRequest{
		User:     allowedUser{Key: q.User, Attributes: q.UserAttributes},
		Action:   q.Action,
		Resource: allowedResource{Resource: q.Resource, Attributes: q.ResourceAttributes},
		Context:  map[string]any{},
	})
	if err != nil {
		return false, fmt.Errorf("encode the PDP check: %w", err)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.URL+"/allowed", bytes.NewReader(body))
	if err != nil {
		return false, fmt.Errorf("the Permit PDP at %s: %w", c.URL, err)
	}
	req.Header.Set("Authorization", "Bearer "+string(c.Key))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", userAgent)
	resp, err := noRedirects.Do(req)
	if err != nil {
		if stopped := caller.Err(); stopped != nil { // not the PDP's doing, whatever the error says
			return false, fmt.Errorf("the Permit PDP at %s: the check was stopped: %w", c.URL, stopped)
		}
		if errors.Is(err, context.DeadlineExceeded) {
			return false, fmt.Errorf("the Permit PDP at %s did not answer within %s", c.URL, timeout)
		}
		if urlErr, ok := errors.AsType[*url.Error](err); ok {
			err = urlErr.Err // the URL is in the message already
		}
		return false, errors.New(c.Key.Scrub(fmt.Sprintf("the Permit PDP at %s: %v", c.URL, err)))
	}
	defer resp.Body.Close()
	b, err := io.ReadAll(io.LimitReader(resp.Body, maxAnswerBytes))
	if err != nil {
		return false, errors.New(c.Key.Scrub(fmt.Sprintf("read the answer of the Permit PDP at %s: %v", c.URL, err)))
	}
	if resp.StatusCode != http.StatusOK {
		return false, &StatusError{URL: c.Key.Scrub(c.URL), Status: resp.StatusCode, Snippet: snippet(c.Key.Scrub(string(b)))}
	}
	var answer struct {
		Allow *bool `json:"allow"`
	}
	if json.Unmarshal(b, &answer) != nil || answer.Allow == nil {
		return false, fmt.Errorf("the Permit PDP at %s answered with no decision", c.URL)
	}
	return *answer.Allow, nil
}

// snippet is the start of an answer, for an error: at most 200 bytes of valid UTF-8, trimmed.
func snippet(s string) string {
	const limit = 200
	s = strings.ToValidUTF8(strings.TrimSpace(s), "?")
	if len(s) > limit {
		s = s[:limit]
	}
	return s
}
