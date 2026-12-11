// Package gatewayjwt verifies the identity token Permit's MCP gateway signs for every call it makes to
// an upstream MCP server: the X-Gateway-Auth header, "Bearer <jwt>". The claims MCP server
// (internal/claims) uses it to refuse any call that did not come through the gateway, and to know whom
// a call is for.
//
// The token is an EdDSA (Ed25519) JWS with a kid, whose claims are iss "agent-security-gateway", sub (the human's
// subject: Permit's user human|<sub>), aud (the upstream URL the gateway called, normalized), exp, nbf,
// iat, jti and tenant (the host's subdomain). It does not name the agent: the gateway signs it for an
// agent's MCP session, but carries only the human the session belongs to.
//
// A Verifier pins the algorithm to EdDSA, takes the key from the gateway's JWKS
// (/.well-known/gateway-jwks.json, cached for its max-age), and requires the issuer, an audience it was
// configured with, the tenant, and a time window that holds. The tenant claim ties a token to your host.
// A token with a type claim, which is not among the claims above, is refused.
package gatewayjwt

import (
	"context"
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"refundagent/internal/loopback"
)

const (
	// Header is where the gateway sends the token to the upstream.
	Header = "X-Gateway-Auth"
	// Issuer is the iss the gateway signs.
	Issuer = "agent-security-gateway"
	// algorithm is the only one the gateway signs with, and the only one accepted.
	algorithm = "EdDSA"

	// leeway absorbs clock skew between the gateway and this verifier, on exp, nbf and iat.
	leeway = 30 * time.Second
	// maxLifetime is the longest-lived token this server takes; the gateway's live 5 minutes by default.
	maxLifetime = time.Hour + time.Minute
	// maxTokenBytes bounds what Verify parses; the gateway's tokens are well under 1 KiB.
	maxTokenBytes = 8 << 10

	// defaultMaxAge is how long a JWKS is kept when its answer names no max-age; the gateway sends 300 s.
	defaultMaxAge = 5 * time.Minute
	minMaxAge     = time.Minute
	maxMaxAge     = time.Hour
	// refetchEvery is the least time between two fetches of the JWKS, so tokens with unknown key IDs
	// cannot make the verifier hammer the gateway.
	refetchEvery = time.Minute
	// maxStale is how long past its max-age a key still verifies while the JWKS cannot be fetched.
	maxStale = time.Hour
	// fetchTimeout bounds one fetch of the JWKS.
	fetchTimeout = 5 * time.Second
	// maxJWKSBytes bounds the JWKS answer read.
	maxJWKSBytes = 64 << 10
)

var (
	// ErrNoToken means the request carries no X-Gateway-Auth header.
	ErrNoToken = errors.New("no " + Header + " header: the call did not come through Permit's MCP gateway")
	// ErrInvalid means the token is not one the gateway signed for this host and upstream, or no
	// longer holds. Every refusal wraps it.
	ErrInvalid = errors.New("invalid gateway token")
	// ErrUnavailable means the gateway's JWKS could not be fetched, so no token can be verified.
	ErrUnavailable = errors.New("the gateway's JWKS is unavailable")
)

// subjectPattern is what this server takes as a subject. It becomes part of a Permit user key
// (human|<sub>), so it must not hold a separator.
var subjectPattern = regexp.MustCompile(`^[A-Za-z0-9._-]{1,128}$`)

// strictB64 decodes base64url without padding, and refuses a non-canonical encoding.
var strictB64 = base64.RawURLEncoding.Strict()

// Claims are what a verified token says.
type Claims struct {
	Subject   string // the human's subject: Permit's user human|<Subject>
	Tenant    string // the host's subdomain
	Audience  string // the upstream URL the gateway called, the configured audience that matched
	ID        string // jti
	IssuedAt  time.Time
	NotBefore time.Time
	ExpiresAt time.Time
}

// Human is the Permit user key of the human the token was signed for, as the gateway keys humans.
func (c Claims) Human() string { return "human|" + c.Subject }

// Options configure a Verifier.
type Options struct {
	// JWKSURL is the gateway's JWKS: https://<host>.agent.security/.well-known/gateway-jwks.json.
	// It must be https, or http to this machine (a test).
	JWKSURL string
	// Tenant is the host's subdomain, which the tenant claim must equal.
	Tenant string
	// Audiences are the upstream URLs a token may be for: the MCP servers that forward it. They match
	// as the gateway normalizes them: the host in lower case, without trailing slashes.
	Audiences []string
	// Now is the clock; nil is time.Now.
	Now func() time.Time
}

// Verifier verifies gateway tokens. It is safe for concurrent use. New makes one.
type Verifier struct {
	jwksURL   string
	tenant    string
	audiences map[string]bool
	http      *http.Client
	now       func() time.Time

	mu        sync.Mutex
	keys      map[string]ed25519.PublicKey // by kid, from the last good fetch
	expires   time.Time                    // when keys is due for a refresh
	lastFetch time.Time                    // the last fetch, good or not
	fetchErr  error                        // why the last fetch failed; nil when it did not
	inflight  chan struct{}                // non-nil while a fetch runs; closed when it ends
}

// New checks the options and returns a Verifier. It fetches nothing until the first Verify.
func New(opts Options) (*Verifier, error) {
	var errs []error
	if opts.JWKSURL == "" {
		errs = append(errs, errors.New("no JWKS URL: give the gateway's /.well-known/gateway-jwks.json"))
	} else if err := checkJWKSURL(opts.JWKSURL); err != nil {
		errs = append(errs, err)
	}
	if opts.Tenant == "" {
		errs = append(errs, errors.New("no tenant: give the host's subdomain, which every token's tenant claim must equal"))
	}
	audiences := map[string]bool{}
	for _, a := range opts.Audiences {
		if a = strings.TrimSpace(a); a != "" {
			audiences[NormalizeAudience(a)] = true
		}
	}
	if len(audiences) == 0 {
		errs = append(errs, errors.New("no audience: give the upstream URLs a token may be signed for"))
	}
	if err := errors.Join(errs...); err != nil {
		return nil, err
	}
	v := &Verifier{jwksURL: opts.JWKSURL, tenant: opts.Tenant, audiences: audiences, now: opts.Now,
		http: &http.Client{Timeout: fetchTimeout, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
	if v.now == nil {
		v.now = time.Now
	}
	return v, nil
}

// checkJWKSURL accepts https, or http to this machine.
func checkJWKSURL(raw string) error {
	u, err := url.Parse(raw)
	switch {
	case err != nil:
		return fmt.Errorf("JWKS URL %q: %w", raw, err)
	case u.Host == "" || u.User != nil:
		return fmt.Errorf("JWKS URL %q needs a host and no credentials", u.Redacted())
	case u.Scheme == "https", u.Scheme == "http" && loopback.Host(u.Host):
		return nil
	default:
		return fmt.Errorf("JWKS URL %q must be https (or http to this machine, for a test)", raw)
	}
}

// NormalizeAudience is an upstream URL as the gateway signs it: the host in lower case, and no
// trailing slash, the root's included.
func NormalizeAudience(raw string) string {
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" {
		return strings.TrimRight(raw, "/")
	}
	u.Host = strings.ToLower(u.Host)
	u.Path = strings.TrimRight(u.Path, "/")
	u.RawPath = ""
	return strings.TrimRight(u.String(), "/")
}

// Token is the token in h's X-Gateway-Auth header, "Bearer <jwt>". No header is ErrNoToken; a header
// that is not one bearer token wraps ErrInvalid.
func Token(h http.Header) (string, error) {
	values := h.Values(Header)
	switch len(values) {
	case 0:
		return "", ErrNoToken
	case 1:
	default:
		return "", fmt.Errorf("%w: %d %s headers", ErrInvalid, len(values), Header)
	}
	scheme, token, ok := strings.Cut(strings.TrimSpace(values[0]), " ")
	token = strings.TrimSpace(token)
	if !ok || !strings.EqualFold(scheme, "Bearer") || token == "" {
		return "", fmt.Errorf(`%w: the %s header is not "Bearer <token>"`, ErrInvalid, Header)
	}
	return token, nil
}

// header is the JWS header, the fields Verify reads.
type header struct {
	Alg  string          `json:"alg"`
	Kid  string          `json:"kid"`
	Typ  string          `json:"typ"`
	Crit json.RawMessage `json:"crit"`
}

// rawClaims are the claims as signed. Type is set when the token has a type claim at all.
type rawClaims struct {
	Iss    string          `json:"iss"`
	Sub    string          `json:"sub"`
	Aud    audience        `json:"aud"`
	Exp    *numericDate    `json:"exp"`
	Nbf    *numericDate    `json:"nbf"`
	Iat    *numericDate    `json:"iat"`
	Jti    string          `json:"jti"`
	Tenant string          `json:"tenant"`
	Type   json.RawMessage `json:"type"`
}

// audience is the aud claim: one string, or a list of them.
type audience []string

func (a *audience) UnmarshalJSON(b []byte) error {
	var one string
	if err := json.Unmarshal(b, &one); err == nil {
		*a = audience{one}
		return nil
	}
	var many []string
	if err := json.Unmarshal(b, &many); err != nil {
		return errors.New("aud is neither a string nor a list of strings")
	}
	*a = many
	return nil
}

// numericDate is a JWT NumericDate: seconds since the epoch, an integer or not.
type numericDate struct{ time.Time }

func (d *numericDate) UnmarshalJSON(b []byte) error {
	f, err := strconv.ParseFloat(string(b), 64)
	if err != nil || f < 0 || f > 1e11 {
		return fmt.Errorf("%s is not a date in seconds", b)
	}
	sec := int64(f)
	d.Time = time.Unix(sec, int64((f-float64(sec))*1e9)).UTC()
	return nil
}

// invalid is an ErrInvalid with the reason.
func invalid(format string, args ...any) error {
	return fmt.Errorf("%w: %s", ErrInvalid, fmt.Sprintf(format, args...))
}

// Verify checks that token is one the gateway signed for this tenant and one of the audiences, and that
// it holds now, and returns its claims. A refusal wraps ErrInvalid with the reason; when the gateway's
// JWKS cannot be fetched, the error wraps ErrUnavailable. No error quotes the token.
func (v *Verifier) Verify(ctx context.Context, token string) (Claims, error) {
	if len(token) > maxTokenBytes {
		return Claims{}, invalid("%d bytes is too long for a gateway token", len(token))
	}
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return Claims{}, invalid("a JWS has three dot-separated parts, not %d", len(parts))
	}
	var h header
	if err := decodePart(parts[0], &h); err != nil {
		return Claims{}, invalid("header: %v", err)
	}
	switch {
	case h.Alg != algorithm:
		return Claims{}, invalid("algorithm %q: the gateway signs with %s only", h.Alg, algorithm)
	case h.Kid == "":
		return Claims{}, invalid("no kid in the header: the gateway names its key")
	case h.Crit != nil:
		return Claims{}, invalid("a crit header, which the gateway never sets")
	case h.Typ != "" && !strings.EqualFold(h.Typ, "JWT"):
		return Claims{}, invalid("header typ %q, not JWT", h.Typ)
	}
	sig, err := strictB64.DecodeString(parts[2])
	if err != nil || len(sig) != ed25519.SignatureSize {
		return Claims{}, invalid("the signature is not %d bytes of base64url", ed25519.SignatureSize)
	}
	pub, err := v.key(ctx, h.Kid)
	if err != nil {
		return Claims{}, err
	}
	if !ed25519.Verify(pub, []byte(parts[0]+"."+parts[1]), sig) {
		return Claims{}, invalid("the signature does not verify with the gateway's key %q", h.Kid)
	}
	var rc rawClaims
	if err := decodePart(parts[1], &rc); err != nil {
		return Claims{}, invalid("claims: %v", err)
	}
	return v.check(rc)
}

// decodePart decodes one base64url part of the token as JSON into v.
func decodePart(part string, v any) error {
	b, err := strictB64.DecodeString(part)
	if err != nil {
		return errors.New("not unpadded base64url")
	}
	if err := json.Unmarshal(b, v); err != nil {
		return fmt.Errorf("not the JSON object expected: %v", err)
	}
	return nil
}

// check checks the claims of a token whose signature verified.
func (v *Verifier) check(rc rawClaims) (Claims, error) {
	now := v.now()
	switch {
	case rc.Iss != Issuer:
		return Claims{}, invalid("issuer %q, not %q", rc.Iss, Issuer)
	case rc.Type != nil:
		return Claims{}, invalid("a type claim, which a token for an MCP upstream does not have")
	case rc.Tenant != v.tenant:
		return Claims{}, invalid("tenant %q, not this host %q", rc.Tenant, v.tenant)
	case !subjectPattern.MatchString(rc.Sub):
		return Claims{}, invalid("subject %q does not fit a Permit user key (letters, digits, '.', '_' and '-')", rc.Sub)
	case rc.Exp == nil:
		return Claims{}, invalid("no exp: the gateway's tokens expire")
	case !now.Before(rc.Exp.Add(leeway)):
		return Claims{}, invalid("expired at %s", rc.Exp.Format(time.RFC3339))
	case rc.Nbf != nil && now.Add(leeway).Before(rc.Nbf.Time):
		return Claims{}, invalid("not valid before %s", rc.Nbf.Format(time.RFC3339))
	case rc.Iat != nil && now.Add(leeway).Before(rc.Iat.Time):
		return Claims{}, invalid("issued at %s, in the future", rc.Iat.Format(time.RFC3339))
	}
	start := now
	switch {
	case rc.Nbf != nil:
		start = rc.Nbf.Time
	case rc.Iat != nil:
		start = rc.Iat.Time
	}
	if rc.Exp.Sub(start) > maxLifetime {
		return Claims{}, invalid("a lifetime of %s, longer than this server takes", rc.Exp.Sub(start).Round(time.Second))
	}
	matched := ""
	for _, a := range rc.Aud {
		if v.audiences[a] {
			matched = a
			break
		}
	}
	if matched == "" {
		return Claims{}, invalid("audience %q is not this server's URL", strings.Join(rc.Aud, ", "))
	}
	c := Claims{Subject: rc.Sub, Tenant: rc.Tenant, Audience: matched, ID: rc.Jti, ExpiresAt: rc.Exp.Time}
	if rc.Nbf != nil {
		c.NotBefore = rc.Nbf.Time
	}
	if rc.Iat != nil {
		c.IssuedAt = rc.Iat.Time
	}
	return c, nil
}

// key is the gateway's public key kid, from the cached JWKS, fetched again when it is due or does not
// hold kid. A fetch runs once at a time; the others wait for it. When a fetch fails, a key already held
// still serves for maxStale past its max-age.
func (v *Verifier) key(ctx context.Context, kid string) (ed25519.PublicKey, error) {
	tried := false
	for {
		v.mu.Lock()
		now := v.now()
		k, known := v.keys[kid]
		if known && now.Before(v.expires) {
			v.mu.Unlock()
			return k, nil
		}
		if wait := v.inflight; wait != nil {
			v.mu.Unlock()
			select {
			case <-wait:
				tried = true
				continue
			case <-ctx.Done():
				return nil, fmt.Errorf("%w: %w", ErrUnavailable, ctx.Err())
			}
		}
		if tried || (!v.lastFetch.IsZero() && now.Sub(v.lastFetch) < refetchEvery) {
			err := v.fetchErr
			stale := now.Before(v.expires.Add(maxStale))
			v.mu.Unlock()
			switch {
			case known && stale:
				return k, nil
			case err != nil:
				return nil, fmt.Errorf("%w: %w", ErrUnavailable, err)
			case known:
				return nil, fmt.Errorf("%w: its key %q is past its max-age", ErrUnavailable, kid)
			default:
				return nil, invalid("the gateway's JWKS has no key %q", kid)
			}
		}
		wait := make(chan struct{})
		v.inflight = wait
		v.mu.Unlock()

		keys, maxAge, err := v.fetch(ctx)

		v.mu.Lock()
		v.lastFetch = v.now()
		v.fetchErr = err
		if err == nil {
			v.keys, v.expires = keys, v.lastFetch.Add(maxAge)
		}
		v.inflight = nil
		close(wait)
		v.mu.Unlock()
		tried = true
	}
}

// jwk is one key of a JWKS, the fields an Ed25519 key has.
type jwk struct {
	Kty string `json:"kty"`
	Crv string `json:"crv"`
	X   string `json:"x"`
	Kid string `json:"kid"`
	Alg string `json:"alg"`
	Use string `json:"use"`
}

// fetch reads the JWKS: its Ed25519 signing keys by kid, and how long to keep them. Its own timeout,
// not the caller's cancellation, bounds it, since other verifications wait for the same fetch.
func (v *Verifier) fetch(ctx context.Context) (map[string]ed25519.PublicKey, time.Duration, error) {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), fetchTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, v.jwksURL, nil)
	if err != nil {
		return nil, 0, fmt.Errorf("JWKS %s: %w", v.jwksURL, err)
	}
	req.Header.Set("Accept", "application/jwk-set+json, application/json")
	resp, err := v.http.Do(req)
	if err != nil {
		return nil, 0, fmt.Errorf("fetch the JWKS: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, 0, fmt.Errorf("JWKS %s answered HTTP %d", v.jwksURL, resp.StatusCode)
	}
	if ct, _, err := mime.ParseMediaType(resp.Header.Get("Content-Type")); err == nil && ct != "application/jwk-set+json" && ct != "application/json" {
		return nil, 0, fmt.Errorf("JWKS %s answered %s, not a JWKS", v.jwksURL, ct)
	}
	var set struct {
		Keys []jwk `json:"keys"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, maxJWKSBytes)).Decode(&set); err != nil {
		return nil, 0, fmt.Errorf("JWKS %s: %w", v.jwksURL, err)
	}
	keys := map[string]ed25519.PublicKey{}
	for _, k := range set.Keys {
		if k.Kty != "OKP" || k.Crv != "Ed25519" || k.Kid == "" || (k.Alg != "" && k.Alg != algorithm) || (k.Use != "" && k.Use != "sig") {
			continue
		}
		x, err := strictB64.DecodeString(k.X)
		if err != nil || len(x) != ed25519.PublicKeySize {
			continue
		}
		keys[k.Kid] = ed25519.PublicKey(x)
	}
	if len(keys) == 0 {
		return nil, 0, fmt.Errorf("JWKS %s holds no Ed25519 signing key", v.jwksURL)
	}
	return keys, maxAge(resp.Header.Get("Cache-Control")), nil
}

// maxAge is the max-age of a Cache-Control header, between a minute and an hour, or defaultMaxAge.
func maxAge(cacheControl string) time.Duration {
	for d := range strings.SplitSeq(cacheControl, ",") {
		name, value, ok := strings.Cut(strings.TrimSpace(d), "=")
		if !ok || !strings.EqualFold(name, "max-age") {
			continue
		}
		n, err := strconv.Atoi(strings.Trim(value, `"`))
		if err != nil {
			break
		}
		return min(max(time.Duration(n)*time.Second, minMaxAge), maxMaxAge)
	}
	return defaultMaxAge
}
