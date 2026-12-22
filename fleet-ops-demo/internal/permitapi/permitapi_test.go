package permitapi

import (
	"errors"
	"fmt"
	"slices"
	"testing"

	"github.com/permitio/permit-golang/v2"
)

func TestStatus(t *testing.T) {
	for name, tc := range map[string]struct {
		err  error
		want int
	}{
		"HTTPError":         {&HTTPError{Method: "GET", Path: "/v1/x", StatusCode: 429, Status: "429 Too Many Requests"}, 429},
		"wrapped HTTPError": {fmt.Errorf("reading the policy: %w", &HTTPError{StatusCode: 404, Status: "404 Not Found"}), 404},
		"no status":         {errors.New("connection refused"), 0},
	} {
		t.Run(name, func(t *testing.T) {
			if got := Status(tc.err); got != tc.want {
				t.Errorf("got %d, want %d", got, tc.want)
			}
		})
	}
}

var (
	conflict = &permit.Error{StatusCode: 409}
	broken   = &permit.Error{StatusCode: 500}
)

func TestIgnore(t *testing.T) {
	if err := Ignore(conflict, permit.ErrConflict); err != nil {
		t.Errorf("an ignored conflict: %v", err)
	}
	if err := Ignore(broken, permit.ErrConflict); !errors.Is(err, broken) {
		t.Errorf("a 500: got %v, want it returned", err)
	}
	if err := Ignore(nil, permit.ErrConflict); err != nil {
		t.Errorf("no error: got %v", err)
	}
}

func TestEnsure(t *testing.T) {
	failed := errors.New("update failed")
	for name, tc := range map[string]struct {
		create, update error
		updated        bool
		want           error
	}{
		"created":                   {nil, failed, false, nil},
		"exists: updated":           {conflict, nil, true, nil},
		"exists: the update fails":  {conflict, failed, true, failed},
		"create fails: not updated": {broken, nil, false, broken},
	} {
		t.Run(name, func(t *testing.T) {
			updated := false
			err := Ensure(func() error { return tc.create }, func() error { updated = true; return tc.update })
			if !errors.Is(err, tc.want) || updated != tc.updated {
				t.Fatalf("got %v, updated %v; want %v, %v", err, updated, tc.want, tc.updated)
			}
		})
	}
}

// A list that fails halfway is an error: sync deletes what a list doesn't have a match for.
func TestCollect(t *testing.T) {
	pages := func(failAt int) func(yield func(int, error) bool) {
		return func(yield func(int, error) bool) {
			for n := range 3 {
				if n == failAt {
					yield(0, broken)
					return
				}
				if !yield(n, nil) {
					return
				}
			}
		}
	}
	if got, err := Collect(pages(-1)); err != nil || !slices.Equal(got, []int{0, 1, 2}) {
		t.Errorf("got %v, %v", got, err)
	}
	if got, err := Collect(pages(2)); !errors.Is(err, broken) || got != nil {
		t.Errorf("a failed page: got %v, %v; want no items and the error", got, err)
	}
}

func TestCreateAgain(t *testing.T) {
	saved := createAgainWait
	createAgainWait = 0
	t.Cleanup(func() { createAgainWait = saved })

	attempts := 0
	run := func(answers ...error) error {
		attempts = 0
		return CreateAgain(func() error {
			err := answers[min(attempts, len(answers)-1)]
			attempts++
			return err
		})
	}
	if err := run(conflict, conflict, nil); err != nil || attempts != 3 {
		t.Errorf("got %v after %d attempts, want success on the third", err, attempts)
	}
	if err := run(broken); !errors.Is(err, broken) || attempts != 1 {
		t.Errorf("a 500: got %v after %d attempts, want it returned at once", err, attempts)
	}
	if err := run(conflict); !errors.Is(err, permit.ErrConflict) || attempts != 6 {
		t.Errorf("still there: got %v after %d attempts, want the conflict after six", err, attempts)
	}
}
