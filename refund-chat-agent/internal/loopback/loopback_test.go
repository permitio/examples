package loopback_test

import (
	"testing"

	"github.com/stretchr/testify/require"

	"refundagent/internal/loopback"
)

func TestHost(t *testing.T) {
	t.Parallel()
	for host, want := range map[string]bool{
		"127.0.0.1:8080":     true,
		"127.0.0.1":          true,
		"localhost:8090":     true,
		"LOCALHOST":          true,
		"[::1]:8080":         true,
		"127.1.2.3:80":       true,
		"evil.example:8080":  false,
		"localhost.evil:80":  false,
		"10.0.0.9:8080":      false,
		"":                   false,
		"127.0.0.1.nip.io:1": false,
	} {
		require.Equal(t, want, loopback.Host(host), host)
	}
}
