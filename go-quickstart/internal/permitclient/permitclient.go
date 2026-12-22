// Package permitclient builds the Permit Go SDK client, the way the Go SDK quickstart does, and
// adds the calls the app and the setup need on top of the SDK's own methods.
package permitclient

import (
	"context"
	"errors"
	"time"

	"github.com/permitio/permit-golang/v2"
	"github.com/permitio/permit-golang/v2/models"

	"goquickstart/internal/config"
)

// callTimeout bounds each call to Permit or to the PDP, retries included. It is shorter than the
// app's write timeout, so that a PDP that hangs gets the caller a 503 and not a closed connection.
const callTimeout = 5 * time.Second

// Client is the SDK client. Check and Close come from the SDK unchanged.
type Client struct {
	*permit.Client
}

// New connects the SDK to Permit's API (for writes) and to the PDP (for checks). It sends no
// request, and fails when a setting is not usable, such as a URL without http:// or https://.
func New(settings config.Settings) (Client, error) {
	client, err := permit.New(
		permit.WithAPIKey(settings.APIKey),
		permit.WithAPIURL(settings.APIURL),
		permit.WithPDPURL(settings.PDPURL),
		permit.WithTimeout(callTimeout),
	)
	return Client{client}, err
}

// SyncUser creates the user, or updates it when it exists.
func (c Client) SyncUser(ctx context.Context, user models.UserCreate) error {
	_, err := c.Users.Sync(ctx, user)
	return err
}

// AssignRole gives the user the role in the tenant.
func (c Client) AssignRole(ctx context.Context, userKey, roleKey, tenantKey string) error {
	_, err := c.Users.AssignRole(ctx, userKey, models.UserRoleCreate{Role: roleKey, Tenant: tenantKey})
	return err
}

// ResourceExists tells whether the environment has a resource type with the key.
func (c Client) ResourceExists(ctx context.Context, key string) (bool, error) {
	_, err := c.Resources.Get(ctx, key)
	if errors.Is(err, permit.ErrNotFound) {
		return false, nil
	}
	return err == nil, err
}
