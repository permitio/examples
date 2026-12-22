// Package permitapi has small helpers around the SDK's calls to the Permit API: treat "already
// exists" as a result, read every page of a list, and create again what was just deleted. The SDK
// itself bounds each call and sends it again when rate-limited (see settings.Client).
package permitapi

import (
	"errors"
	"fmt"
	"iter"
	"time"

	"github.com/permitio/permit-golang/v2"
)

// HTTPError is a non-200 answer to a request made without the SDK, to the PDP or its OPA.
type HTTPError struct {
	Method, Path string
	StatusCode   int
	Status       string // the status line, e.g. "429 Too Many Requests"
}

func (e *HTTPError) Error() string { return fmt.Sprintf("%s %s: %s", e.Method, e.Path, e.Status) }

// Status is the HTTP status of an HTTPError, or 0 when the error carries none.
func Status(err error) int {
	if he, ok := errors.AsType[*HTTPError](err); ok {
		return he.StatusCode
	}
	return 0
}

// Ignore returns nil when err matches target, such as permit.ErrConflict, and err otherwise.
func Ignore(err, target error) error {
	if errors.Is(err, target) {
		return nil
	}
	return err
}

// Ensure creates the object. If it already exists, it runs update instead.
func Ensure(create, update func() error) error {
	err := create()
	if errors.Is(err, permit.ErrConflict) {
		return update()
	}
	return err
}

// Collect reads every item of an SDK iterator, such as client.Users.All. A page that fails is an
// error, never a shorter list.
func Collect[T any](items iter.Seq2[T, error]) ([]T, error) {
	var all []T
	for item, err := range items {
		if err != nil {
			return nil, err
		}
		all = append(all, item)
	}
	return all, nil
}

// createAgainWait is the wait between CreateAgain's attempts.
var createAgainWait = 500 * time.Millisecond

// CreateAgain creates an object that was just deleted with the same key, retrying while Permit still
// reports the old one.
func CreateAgain(create func() error) error {
	var err error
	for range 6 {
		if err = create(); !errors.Is(err, permit.ErrConflict) {
			return err
		}
		time.Sleep(createAgainWait)
	}
	return err
}
