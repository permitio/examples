package policy

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/stretchr/testify/require"
)

const key = "not-a-real-key-SECRET"

// fakePermit keeps what is written to it, as Permit's API does for the calls Apply makes.
type fakePermit struct {
	mu      sync.Mutex
	objects map[string]map[string]any // path of an object -> the object
	lists   map[string][]map[string]any
	writes  []string // "METHOD path body"
	refuse  int      // when set, the status of every write, with an answer that quotes the request's key
}

func (f *fakePermit) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if r.Header.Get("Authorization") != "Bearer "+key {
		http.Error(w, "bad key", http.StatusUnauthorized)
		return
	}
	answer := func(v any) { _ = json.NewEncoder(w).Encode(v) }
	path := strings.Replace(r.URL.Path, "/p/e/", "/", 1)
	list := strings.HasSuffix(path, "/set_rules") || strings.HasSuffix(path, "/role_assignments")
	if r.Method != http.MethodGet {
		b, _ := io.ReadAll(r.Body)
		var body map[string]any
		if err := json.Unmarshal(b, &body); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		if f.refuse != 0 {
			http.Error(w, strings.Repeat("x", 290)+r.Header.Get("Authorization"), f.refuse)
			return
		}
		f.writes = append(f.writes, r.Method+" "+path+" "+string(b))
		switch {
		case list:
			f.lists[path] = append(f.lists[path], body)
		case r.Method == http.MethodPatch:
			for k, v := range body {
				f.objects[path][k] = v
			}
		default:
			f.objects[path+"/"+body["key"].(string)] = body
		}
		answer(body)
		return
	}
	switch {
	case path == "/v2/api-key/scope":
		answer(map[string]string{"project_id": "p", "environment_id": "e"})
	case list:
		found := []map[string]any{}
		for _, item := range f.lists[path] {
			match := true
			for name := range r.URL.Query() {
				want := r.URL.Query().Get(name)
				if name == "user_set" {
					want = strings.TrimPrefix(want, "__autogen_")
				}
				match = match && item[name] == want
			}
			if match {
				found = append(found, item)
			}
		}
		if strings.HasSuffix(path, "/set_rules") {
			answer(found)
		} else {
			answer(map[string]any{"data": found})
		}
	case f.objects[path] == nil:
		http.NotFound(w, r)
	default:
		answer(f.objects[path])
	}
}

func start(t *testing.T) (*fakePermit, API) {
	t.Helper()
	f := &fakePermit{objects: map[string]map[string]any{}, lists: map[string][]map[string]any{}}
	srv := httptest.NewServer(f)
	t.Cleanup(srv.Close)
	return f, API{URL: srv.URL, Key: key}
}

func TestApply(t *testing.T) {
	t.Parallel()
	f, api := start(t)
	n, err := api.Apply(t.Context(), io.Discard)
	require.NoError(t, err)
	require.Equal(t, 12, n, "a resource, a role, 4 sets, 4 rules, a user and an assignment")

	set := f.objects["/v2/schema/condition_sets/refund_us_exception"]
	b, err := json.Marshal(set["conditions"])
	require.NoError(t, err)
	require.JSONEq(t, `{"allOf":[{"allOf":[{"resource.region":{"equals":"US"}},{"resource.amount":{"less-than-equals":2000}},{"resource.verification":{"equals":"voice"}}]}]}`, string(b))
	require.Equal(t, "resourceset", set["type"])
	require.Equal(t, "refund", set["resource_id"])
	require.Contains(t, f.lists["/v2/facts/set_rules"], map[string]any{"user_set": "claims_agent", "permission": "refund:issue_exception", "resource_set": "refund_us_exception", "is_role": true})
	require.Equal(t, []map[string]any{{"user": "claims-agent", "role": "claims_agent", "tenant": "default"}}, f.lists["/v2/facts/role_assignments"])
	for _, w := range f.writes {
		require.NotContains(t, w, `"equals":"APAC"`, "no set covers APAC")
	}

	n, err = api.Apply(t.Context(), io.Discard)
	require.NoError(t, err)
	require.Zero(t, n, "a second run changes nothing")
}

func TestApplyRestoresAChangedLimit(t *testing.T) {
	t.Parallel()
	f, api := start(t)
	_, err := api.Apply(t.Context(), io.Discard)
	require.NoError(t, err)
	f.objects["/v2/schema/condition_sets/refund_eu_agent_limit"]["conditions"] = map[string]any{"allOf": []any{}}
	f.writes = nil
	n, err := api.Apply(t.Context(), io.Discard)
	require.NoError(t, err)
	require.Equal(t, 1, n)
	require.Len(t, f.writes, 1)
	require.Contains(t, f.writes[0], "PATCH /v2/schema/condition_sets/refund_eu_agent_limit")
}

func TestApplyLeavesAnotherRefundResourceAlone(t *testing.T) {
	t.Parallel()
	f, api := start(t)
	f.objects["/v2/schema/resources/refund"] = map[string]any{"key": "refund", "actions": map[string]any{"read": map[string]any{}}}
	_, err := api.Apply(t.Context(), io.Discard)
	require.ErrorContains(t, err, "another resource type with this key")
	require.Empty(t, f.writes)
}

func TestApplyLeavesAnotherSetAlone(t *testing.T) {
	t.Parallel()
	for name, set := range map[string]map[string]any{
		"on another resource type": {"type": "resourceset", "resource_id": "0b5c", "resource": map[string]any{"key": "invoice"}},
		"a user set":               {"type": "userset"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f, api := start(t)
			f.objects["/v2/schema/condition_sets/refund_us_agent_limit"] = set
			_, err := api.Apply(t.Context(), io.Discard)
			require.ErrorContains(t, err, "another set with this key")
			for _, w := range f.writes {
				require.NotContains(t, w, "PATCH")
			}
		})
	}
}

// Permit names a set's resource type by its ID, and sends the type along.
func TestApplyUpdatesItsOwnSetNamedByID(t *testing.T) {
	t.Parallel()
	f, api := start(t)
	f.objects["/v2/schema/condition_sets/refund_us_agent_limit"] = map[string]any{"type": "resourceset", "resource_id": "0b5c", "resource": map[string]any{"key": "refund"}}
	_, err := api.Apply(t.Context(), io.Discard)
	require.NoError(t, err)
	require.NotEmpty(t, f.objects["/v2/schema/condition_sets/refund_us_agent_limit"]["conditions"])
}

// A refused write is an error, a conflict too, and shows no part of the key, even where the answer is cut.
func TestApplyReportsARefusedWrite(t *testing.T) {
	t.Parallel()
	f, api := start(t)
	f.refuse = http.StatusConflict
	n, err := api.Apply(t.Context(), io.Discard)
	require.ErrorContains(t, err, "resource refund: the Permit API answered HTTP 409")
	require.NotContains(t, err.Error(), key[:3])
	require.Zero(t, n)
}

func TestApplyStopsOnARefusedKey(t *testing.T) {
	t.Parallel()
	_, api := start(t)
	api.Key = "another-key"
	_, err := api.Apply(t.Context(), io.Discard)
	require.ErrorContains(t, err, "HTTP 401")
	require.NotContains(t, err.Error(), "another-key")
}
