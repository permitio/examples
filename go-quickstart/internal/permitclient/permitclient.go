// Package permitclient builds the Permit Go SDK client, the way the Go SDK quickstart does, and
// adds the two calls the app and the setup need on top of the SDK's own methods.
package permitclient

import (
	"context"
	"errors"

	permitconfig "github.com/permitio/permit-golang/pkg/config"
	permiterrors "github.com/permitio/permit-golang/pkg/errors"
	"github.com/permitio/permit-golang/pkg/permit"
	"go.uber.org/zap"

	"goquickstart/internal/config"
)

// Client is the SDK client. Check and SyncUser come from the SDK unchanged.
type Client struct {
	*permit.Client
}

// New connects the SDK to Permit's API (for writes) and to the PDP (for checks). The SDK's own
// logger is off: it logs expected answers, such as a user that sync is about to create, as errors
// with stack traces. The app and the setup log every error the SDK returns instead.
func New(settings config.Settings) Client {
	permitConfig := permitconfig.NewConfigBuilder(settings.APIKey).
		WithApiUrl(settings.APIURL).
		WithPdpUrl(settings.PDPURL).
		WithLogger(zap.NewNop()).
		Build()
	return Client{permit.NewPermit(permitConfig)}
}

// AssignRole gives the user the role in the tenant.
func (c Client) AssignRole(ctx context.Context, userKey, roleKey, tenantKey string) error {
	_, err := c.Api.Users.AssignRole(ctx, userKey, roleKey, tenantKey)
	return err
}

// ResourceExists tells whether the environment has a resource type with the key.
func (c Client) ResourceExists(ctx context.Context, key string) (bool, error) {
	_, err := c.Api.Resources.Get(ctx, key)
	if err == nil {
		return true, nil
	}
	if hasCode(err, permiterrors.NotFound) {
		return false, nil
	}
	return false, err
}

// IsAlreadyExists tells whether err is Permit's answer to creating something that exists, such
// as a role assignment the user already has.
func IsAlreadyExists(err error) bool {
	return hasCode(err, permiterrors.Conflict) || hasCode(err, permiterrors.DuplicateEntity)
}

func hasCode(err error, code permiterrors.ErrorCode) bool {
	var permitErr permiterrors.PermitError
	return errors.As(err, &permitErr) && permitErr.ErrorCode == code
}
