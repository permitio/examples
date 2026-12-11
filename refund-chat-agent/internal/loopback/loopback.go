// Package loopback tells whether a host name names this machine. The gateway token
// verifier, the PDP client and the admin client accept plain http only to this machine.
package loopback

import (
	"net"
	"net/netip"
	"strings"
)

// Host reports whether a Host header names this machine: localhost or a loopback IP, with or without
// a port.
func Host(hostport string) bool {
	host := hostport
	if h, _, err := net.SplitHostPort(hostport); err == nil {
		host = h
	}
	host = strings.TrimSuffix(strings.TrimPrefix(host, "["), "]")
	if strings.EqualFold(host, "localhost") {
		return true
	}
	ip, err := netip.ParseAddr(host)
	return err == nil && ip.IsLoopback()
}
