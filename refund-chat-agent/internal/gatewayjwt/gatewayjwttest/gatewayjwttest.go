// Package gatewayjwttest stands in for Permit's MCP gateway in tests: it signs tokens as the gateway
// signs X-Gateway-Auth (gatewayjwt), with a key of its own, and serves that key as the gateway's JWKS.
// A test that needs a forgery signs with another Gateway.
package gatewayjwttest

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"refundagent/internal/gatewayjwt"
)

// Gateway is a stand-in gateway: its signing key, and its JWKS, served until the test ends.
type Gateway struct {
	t    *testing.T
	kid  string
	priv ed25519.PrivateKey
	// JWKSURL is where it serves its JWKS, as the gateway serves /.well-known/gateway-jwks.json.
	JWKSURL string
}

// New starts a stand-in gateway with a fresh key, named kid.
func New(t *testing.T, kid string) *Gateway {
	t.Helper()
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	require.NoError(t, err)
	jwks, err := json.Marshal(map[string]any{"keys": []map[string]any{{
		"kty": "OKP", "crv": "Ed25519", "x": base64.RawURLEncoding.EncodeToString(pub), "kid": kid, "alg": "EdDSA", "use": "sig",
	}}})
	require.NoError(t, err)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Cache-Control", "public, max-age=300")
		w.Header().Set("Content-Type", "application/jwk-set+json")
		_, _ = w.Write(jwks)
	}))
	t.Cleanup(srv.Close)
	return &Gateway{t: t, kid: kid, priv: priv, JWKSURL: srv.URL + "/.well-known/gateway-jwks.json"}
}

// Claims are the claims the gateway signs for an upstream call.
func Claims(subject, tenant, audience string, now time.Time) map[string]any {
	return map[string]any{
		"iss": gatewayjwt.Issuer, "sub": subject, "aud": audience, "tenant": tenant, "jti": "c0ffee00-0000-4000-8000-000000000001",
		"exp": now.Add(270 * time.Second).Unix(), "nbf": now.Add(-30 * time.Second).Unix(), "iat": now.Add(-30 * time.Second).Unix(),
	}
}

// Sign signs claims as the gateway does: an EdDSA JWS with its kid.
func (g *Gateway) Sign(claims map[string]any) string {
	g.t.Helper()
	enc := func(v any) string {
		b, err := json.Marshal(v)
		require.NoError(g.t, err)
		return base64.RawURLEncoding.EncodeToString(b)
	}
	input := enc(map[string]any{"alg": "EdDSA", "typ": "JWT", "kid": g.kid}) + "." + enc(claims)
	return input + "." + base64.RawURLEncoding.EncodeToString(ed25519.Sign(g.priv, []byte(input)))
}

// Header is the X-Gateway-Auth value for claims, "Bearer <jwt>", as the gateway sends it.
func (g *Gateway) Header(claims map[string]any) string {
	g.t.Helper()
	return "Bearer " + g.Sign(claims)
}
