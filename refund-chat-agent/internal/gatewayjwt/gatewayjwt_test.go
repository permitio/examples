package gatewayjwt_test

import (
	"crypto/ed25519"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"refundagent/internal/gatewayjwt"
)

const (
	tenant   = "acme-support"
	audience = "https://claims.example.com/mcp"
	subject  = "jane-subject"
)

// t0 is the fake clock's start.
var t0 = time.Date(2026, 1, 5, 9, 0, 0, 0, time.UTC)

// clock is a fake clock the tests move.
type clock struct {
	mu  sync.Mutex
	now time.Time
}

func (c *clock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.now
}

func (c *clock) add(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.now = c.now.Add(d)
}

// key is an Ed25519 key pair with its key ID, as the gateway keeps its signing key.
type key struct {
	kid  string
	pub  ed25519.PublicKey
	priv ed25519.PrivateKey
}

func newKey(t *testing.T, kid string) key {
	t.Helper()
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	require.NoError(t, err)
	return key{kid: kid, pub: pub, priv: priv}
}

func (k key) jwk() map[string]any {
	return map[string]any{"kty": "OKP", "crv": "Ed25519", "x": b64(k.pub), "kid": k.kid, "alg": "EdDSA", "use": "sig"}
}

func b64(b []byte) string { return base64.RawURLEncoding.EncodeToString(b) }

func b64JSON(t *testing.T, v any) string {
	t.Helper()
	b, err := json.Marshal(v)
	require.NoError(t, err)
	return b64(b)
}

// jwks serves a JWKS document, as the gateway's /.well-known/gateway-jwks.json does, and counts the
// fetches. Its keys and status can change mid-test.
type jwks struct {
	srv    *httptest.Server
	hits   atomic.Int32
	mu     sync.Mutex
	keys   []map[string]any
	status int
}

func serveJWKS(t *testing.T, keys ...map[string]any) *jwks {
	t.Helper()
	j := &jwks{keys: keys, status: http.StatusOK}
	j.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		j.hits.Add(1)
		j.mu.Lock()
		defer j.mu.Unlock()
		if j.status != http.StatusOK {
			http.Error(w, "unavailable", j.status)
			return
		}
		w.Header().Set("Cache-Control", "public, max-age=300")
		w.Header().Set("Content-Type", "application/jwk-set+json")
		_ = json.NewEncoder(w).Encode(map[string]any{"keys": j.keys})
	}))
	t.Cleanup(j.srv.Close)
	return j
}

func (j *jwks) set(status int, keys ...map[string]any) {
	j.mu.Lock()
	defer j.mu.Unlock()
	j.status, j.keys = status, keys
}

func (j *jwks) url() string { return j.srv.URL + "/.well-known/gateway-jwks.json" }

// claims are the claims the gateway signs, valid at t0.
func claims() map[string]any {
	return map[string]any{
		"iss": "agent-security-gateway", "sub": subject, "aud": audience,
		"exp": t0.Add(270 * time.Second).Unix(), "nbf": t0.Add(-30 * time.Second).Unix(), "iat": t0.Add(-30 * time.Second).Unix(),
		"jti": "c0ffee00-0000-4000-8000-000000000001", "tenant": tenant,
	}
}

// sign is a compact JWS of the claims with the header, signed with k as the gateway signs.
func sign(t *testing.T, k key, header, c map[string]any) string {
	t.Helper()
	input := b64JSON(t, header) + "." + b64JSON(t, c)
	return input + "." + b64(ed25519.Sign(k.priv, []byte(input)))
}

func gatewayHeader(k key) map[string]any {
	return map[string]any{"alg": "EdDSA", "typ": "JWT", "kid": k.kid}
}

// verifier verifies tokens for the tenant and the audience against j's JWKS, on the clock.
func verifier(t *testing.T, j *jwks, c *clock) *gatewayjwt.Verifier {
	t.Helper()
	v, err := gatewayjwt.New(gatewayjwt.Options{JWKSURL: j.url(), Tenant: tenant, Audiences: []string{audience}, Now: c.Now})
	require.NoError(t, err)
	return v
}

// A token the gateway signed for this tenant and this upstream verifies, and names the human it was
// signed for as Permit keys humans.
func TestVerifyAcceptsAGatewayToken(t *testing.T) {
	t.Parallel()
	k := newKey(t, "kid-1")
	j := serveJWKS(t, k.jwk())
	v := verifier(t, j, &clock{now: t0})

	got, err := v.Verify(t.Context(), sign(t, k, gatewayHeader(k), claims()))
	require.NoError(t, err)
	require.Equal(t, gatewayjwt.Claims{
		Subject: subject, Tenant: tenant, Audience: audience, ID: "c0ffee00-0000-4000-8000-000000000001",
		IssuedAt: t0.Add(-30 * time.Second), NotBefore: t0.Add(-30 * time.Second), ExpiresAt: t0.Add(270 * time.Second),
	}, got)
	require.Equal(t, "human|"+subject, got.Human())
	require.Equal(t, "agent-security-gateway", gatewayjwt.Issuer)
	require.Equal(t, "X-Gateway-Auth", gatewayjwt.Header)
}

// Every token the gateway did not sign, or did not sign for this tenant and upstream, or no longer
// holds, is refused as invalid, with the reason: a forged signature, a changed payload, an expired
// token, an unsigned one, one whose header names another algorithm (including HMAC keyed with the
// public key), and one with a claim out of place.
func TestVerifyRefusesTokensItShouldNot(t *testing.T) {
	t.Parallel()
	k := newKey(t, "kid-1")
	other := newKey(t, "kid-1") // the same key ID, another key: a forgery
	with := func(changes map[string]any) map[string]any {
		c := claims()
		for name, value := range changes {
			if value == nil {
				delete(c, name)
			} else {
				c[name] = value
			}
		}
		return c
	}
	hmacToken := func() string {
		input := b64JSON(t, map[string]any{"alg": "HS256", "typ": "JWT", "kid": k.kid}) + "." + b64JSON(t, claims())
		mac := hmac.New(sha256.New, []byte(b64(k.pub)))
		mac.Write([]byte(input))
		return input + "." + b64(mac.Sum(nil))
	}
	good := sign(t, k, gatewayHeader(k), claims())
	parts := strings.Split(good, ".")
	tests := []struct {
		name, token, want string
	}{
		{"forged: another key with the gateway's key ID", sign(t, other, gatewayHeader(other), claims()), "signature"},
		{"payload changed after signing", parts[0] + "." + b64JSON(t, with(map[string]any{"sub": "someone-else"})) + "." + parts[2], "signature"},
		{"expired", sign(t, k, gatewayHeader(k), with(map[string]any{"exp": t0.Add(-time.Minute).Unix()})), "expired"},
		{"not yet valid", sign(t, k, gatewayHeader(k), with(map[string]any{"nbf": t0.Add(5 * time.Minute).Unix()})), "not valid before"},
		{"issued in the future", sign(t, k, gatewayHeader(k), with(map[string]any{"iat": t0.Add(5 * time.Minute).Unix()})), "issued"},
		{"no expiry", sign(t, k, gatewayHeader(k), with(map[string]any{"exp": nil})), "exp"},
		{"lives too long", sign(t, k, gatewayHeader(k), with(map[string]any{"exp": t0.Add(48 * time.Hour).Unix()})), "lifetime"},
		{"unsigned, alg none", b64JSON(t, map[string]any{"alg": "none", "kid": k.kid}) + "." + parts[1] + ".", "algorithm"},
		{"alg confusion: HS256 keyed with the public key", hmacToken(), "algorithm"},
		{"alg confusion: an EdDSA signature labelled RS256", sign(t, k, map[string]any{"alg": "RS256", "kid": k.kid}, claims()), "algorithm"},
		{"no key ID", sign(t, k, map[string]any{"alg": "EdDSA"}, claims()), "kid"},
		{"a critical header it does not know", sign(t, k, map[string]any{"alg": "EdDSA", "kid": k.kid, "crit": []string{"exp"}}, claims()), "crit"},
		{"another issuer", sign(t, k, gatewayHeader(k), with(map[string]any{"iss": "someone-else"})), "issuer"},
		{"another upstream", sign(t, k, gatewayHeader(k), with(map[string]any{"aud": "http://evil.example/mcp"})), "audience"},
		{"no audience", sign(t, k, gatewayHeader(k), with(map[string]any{"aud": nil})), "audience"},
		{"another tenant", sign(t, k, gatewayHeader(k), with(map[string]any{"tenant": "another-host"})), "tenant"},
		{"a claim this server does not expect", sign(t, k, gatewayHeader(k), with(map[string]any{"type": "other"})), "type"},
		{"no subject", sign(t, k, gatewayHeader(k), with(map[string]any{"sub": ""})), "subject"},
		{"a subject that would break the Permit key", sign(t, k, gatewayHeader(k), with(map[string]any{"sub": "jane|admin"})), "subject"},
		{"two parts", parts[0] + "." + parts[1], "three"},
		{"padded base64", parts[0] + "=." + parts[1] + "." + parts[2], "base64"},
		{"padded claims, so not what was signed", parts[0] + "." + parts[1] + "=." + parts[2], "signature"},
		{"a signature of the wrong length", parts[0] + "." + parts[1] + "." + b64([]byte("short")), "signature"},
		{"oversized", parts[0] + "." + strings.Repeat("A", 20000) + "." + parts[2], "long"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			j := serveJWKS(t, k.jwk())
			_, err := verifier(t, j, &clock{now: t0}).Verify(t.Context(), tt.token)
			require.ErrorIs(t, err, gatewayjwt.ErrInvalid)
			require.ErrorContains(t, err, tt.want)
			require.NotErrorIs(t, err, gatewayjwt.ErrUnavailable)
		})
	}
}

// The audience matches however the configured URL is written, as the gateway normalizes it: the
// host's case and trailing slashes do not count. An audience list matches when one of them does.
func TestVerifyNormalizesTheAudience(t *testing.T) {
	t.Parallel()
	k := newKey(t, "kid-1")
	j := serveJWKS(t, k.jwk())
	v, err := gatewayjwt.New(gatewayjwt.Options{JWKSURL: j.url(), Tenant: tenant, Now: (&clock{now: t0}).Now,
		Audiences: []string{"https://Claims.Example.com/mcp/"}})
	require.NoError(t, err)
	c := claims()
	_, err = v.Verify(t.Context(), sign(t, k, gatewayHeader(k), c))
	require.NoError(t, err)
	c["aud"] = []string{"http://other.example", audience}
	got, err := v.Verify(t.Context(), sign(t, k, gatewayHeader(k), c))
	require.NoError(t, err)
	require.Equal(t, audience, got.Audience, "the audience that matched")
}

// The JWKS is fetched once and kept for its Cache-Control max-age (the gateway sends 300 s), then
// fetched again. Concurrent verifications with nothing cached fetch it once.
func TestVerifyCachesTheJWKS(t *testing.T) {
	t.Parallel()
	k := newKey(t, "kid-1")
	j := serveJWKS(t, k.jwk())
	c := &clock{now: t0}
	v := verifier(t, j, c)

	token := sign(t, k, gatewayHeader(k), claims())
	var wg sync.WaitGroup
	for range 20 {
		wg.Go(func() {
			_, err := v.Verify(t.Context(), token)
			assert.NoError(t, err) // not require: this is not the test's goroutine
		})
	}
	wg.Wait()
	require.Equal(t, int32(1), j.hits.Load())

	c.add(301 * time.Second)
	cl := claims()
	cl["exp"] = c.Now().Add(time.Minute).Unix()
	_, err := v.Verify(t.Context(), sign(t, k, gatewayHeader(k), cl))
	require.NoError(t, err)
	require.Equal(t, int32(2), j.hits.Load(), "fetched again after max-age")
}

// A token signed with a key the cached JWKS does not hold makes it fetch the JWKS again, so a key the
// gateway rotated in verifies at once; an unknown key ID fetches at most once a minute, so forged key
// IDs cannot make it hammer the gateway.
func TestVerifyFetchesANewKeyAtMostOnceAMinute(t *testing.T) {
	t.Parallel()
	old, rotated := newKey(t, "kid-old"), newKey(t, "kid-new")
	j := serveJWKS(t, old.jwk())
	c := &clock{now: t0}
	v := verifier(t, j, c)
	_, err := v.Verify(t.Context(), sign(t, old, gatewayHeader(old), claims()))
	require.NoError(t, err)

	c.add(61 * time.Second)
	j.set(http.StatusOK, old.jwk(), rotated.jwk())
	cl := claims()
	cl["exp"] = c.Now().Add(time.Minute).Unix()
	_, err = v.Verify(t.Context(), sign(t, rotated, gatewayHeader(rotated), cl))
	require.NoError(t, err)
	require.Equal(t, int32(2), j.hits.Load())

	unknown := newKey(t, "kid-unknown")
	for range 5 {
		_, err = v.Verify(t.Context(), sign(t, unknown, gatewayHeader(unknown), cl))
		require.ErrorIs(t, err, gatewayjwt.ErrInvalid)
		require.ErrorContains(t, err, "kid-unknown")
	}
	require.Equal(t, int32(2), j.hits.Load(), "the JWKS was fetched under a minute ago")
}

// Without a JWKS to verify with, the verdict is "unavailable", not "invalid": the caller answers 503
// and fails closed. A key it already holds still verifies for a while when a refresh fails, so a
// blip at the gateway does not stop the example.
func TestVerifyWithoutTheJWKSIsUnavailable(t *testing.T) {
	t.Parallel()
	k := newKey(t, "kid-1")
	j := serveJWKS(t)
	j.set(http.StatusBadGateway)
	c := &clock{now: t0}
	v := verifier(t, j, c)
	_, err := v.Verify(t.Context(), sign(t, k, gatewayHeader(k), claims()))
	require.ErrorIs(t, err, gatewayjwt.ErrUnavailable)
	require.ErrorContains(t, err, "502")

	c.add(2 * time.Minute)
	j.set(http.StatusOK, k.jwk())
	cl := claims()
	cl["exp"] = c.Now().Add(time.Minute).Unix()
	_, err = v.Verify(t.Context(), sign(t, k, gatewayHeader(k), cl))
	require.NoError(t, err)

	c.add(6 * time.Minute) // past max-age: a refresh is due, and it fails
	j.set(http.StatusBadGateway)
	cl["exp"] = c.Now().Add(time.Minute).Unix()
	_, err = v.Verify(t.Context(), sign(t, k, gatewayHeader(k), cl))
	require.NoError(t, err, "the key it holds still verifies")

	c.add(2 * time.Hour) // far past max-age: the stale key is no longer trusted
	cl["exp"] = c.Now().Add(time.Minute).Unix()
	_, err = v.Verify(t.Context(), sign(t, k, gatewayHeader(k), cl))
	require.ErrorIs(t, err, gatewayjwt.ErrUnavailable)
}

// Only Ed25519 signing keys count: a JWKS entry of another kind, curve or use is skipped.
func TestVerifyUsesOnlyEd25519SigningKeys(t *testing.T) {
	t.Parallel()
	k := newKey(t, "kid-1")
	for name, bad := range map[string]map[string]any{
		"RSA":               {"kty": "RSA", "kid": "kid-1", "n": "AQAB", "e": "AQAB"},
		"X25519":            {"kty": "OKP", "crv": "X25519", "x": b64(k.pub), "kid": "kid-1"},
		"for encryption":    {"kty": "OKP", "crv": "Ed25519", "x": b64(k.pub), "kid": "kid-1", "use": "enc"},
		"another algorithm": {"kty": "OKP", "crv": "Ed25519", "x": b64(k.pub), "kid": "kid-1", "alg": "ES256"},
		"a short key":       {"kty": "OKP", "crv": "Ed25519", "x": b64(k.pub[:16]), "kid": "kid-1"},
	} {
		t.Run(name, func(t *testing.T) {
			j := serveJWKS(t, bad)
			_, err := verifier(t, j, &clock{now: t0}).Verify(t.Context(), sign(t, k, gatewayHeader(k), claims()))
			require.Error(t, err)
		})
	}
	j := serveJWKS(t, map[string]any{"kty": "RSA", "kid": "rsa", "n": "AQAB", "e": "AQAB"}, k.jwk())
	_, err := verifier(t, j, &clock{now: t0}).Verify(t.Context(), sign(t, k, gatewayHeader(k), claims()))
	require.NoError(t, err)
}

// The options name a JWKS the verifier may fetch (https, or http to this machine, for tests), the
// tenant, and at least one audience.
func TestNewChecksTheOptions(t *testing.T) {
	t.Parallel()
	ok := gatewayjwt.Options{JWKSURL: "https://" + tenant + ".agent.security/.well-known/gateway-jwks.json", Tenant: tenant, Audiences: []string{audience}}
	_, err := gatewayjwt.New(ok)
	require.NoError(t, err)
	tests := []struct {
		name   string
		change func(*gatewayjwt.Options)
		want   string
	}{
		{"plain http to another host", func(o *gatewayjwt.Options) { o.JWKSURL = "http://gateway.example/.well-known/gateway-jwks.json" }, "https"},
		{"no JWKS", func(o *gatewayjwt.Options) { o.JWKSURL = "" }, "JWKS"},
		{"no tenant", func(o *gatewayjwt.Options) { o.Tenant = "" }, "tenant"},
		{"no audience", func(o *gatewayjwt.Options) { o.Audiences = nil }, "audience"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			o := ok
			tt.change(&o)
			_, err := gatewayjwt.New(o)
			require.ErrorContains(t, err, tt.want)
		})
	}
}

// The token comes from the X-Gateway-Auth header as the gateway sends it, "Bearer <jwt>".
func TestToken(t *testing.T) {
	t.Parallel()
	tests := []struct {
		name, value, want string
		err               error
	}{
		{"bearer", "Bearer abc.def.ghi", "abc.def.ghi", nil},
		{"any case", "bearer abc.def.ghi", "abc.def.ghi", nil},
		{"absent", "", "", gatewayjwt.ErrNoToken},
		{"no scheme", "abc.def.ghi", "", gatewayjwt.ErrInvalid},
		{"another scheme", "Basic abc", "", gatewayjwt.ErrInvalid},
		{"empty token", "Bearer ", "", gatewayjwt.ErrInvalid},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			h := http.Header{}
			if tt.value != "" {
				h.Set(gatewayjwt.Header, tt.value)
			}
			got, err := gatewayjwt.Token(h)
			if tt.err != nil {
				require.ErrorIs(t, err, tt.err)
				return
			}
			require.NoError(t, err)
			require.Equal(t, tt.want, got)
		})
	}
	h := http.Header{}
	h.Add(gatewayjwt.Header, "Bearer a.b.c")
	h.Add(gatewayjwt.Header, "Bearer d.e.f")
	_, err := gatewayjwt.Token(h)
	require.ErrorIs(t, err, gatewayjwt.ErrInvalid, "two tokens: which one would the caller mean?")
}

// An error never quotes the token: it is a bearer credential while it lives.
func TestErrorsNeverQuoteTheToken(t *testing.T) {
	t.Parallel()
	k := newKey(t, "kid-1")
	j := serveJWKS(t, newKey(t, "kid-1").jwk())
	token := sign(t, k, gatewayHeader(k), claims())
	_, err := verifier(t, j, &clock{now: t0}).Verify(t.Context(), token)
	require.Error(t, err)
	for _, part := range strings.Split(token, ".") {
		require.NotContains(t, err.Error(), part)
	}
	require.NotContains(t, fmt.Sprint(err), token)
}
