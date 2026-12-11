// Command mockpermit stands in for Permit in the browser test (e2e/), so CI runs the app with no
// Permit account, no API key and no PDP container. Test-only: nothing outside e2e/ starts it.
//
// One server plays three parts:
//   - the Permit API: the reads the app makes at start (organizations, resource instances, parent
//     links, role assignments, people), answered from the seed in internal/model, as `make reset`
//     leaves Permit. Writes are refused: the test makes none.
//   - the PDP (/allowed, /allowed/bulk, /healthy): each check is answered from a fixture,
//     e2e/testdata/decisions.json, that lists per person and acting organization ("rachel @acme")
//     the checks the policy allows ("view asset:acme-hou-01"). Anything not listed is denied, as a
//     PDP fails closed.
//   - the PDP's OPA (/v1/...): the loaded policy, which the app reads to show "Custom rules loaded".
//
// With MOCK_PDP_UPSTREAM set to a real PDP's URL, it records instead: every check goes to that PDP,
// its answer goes back to the app unchanged, and the allowed checks are written to the fixture.
//
//	MOCK_ADDR=127.0.0.1:7291 MOCK_DECISIONS=e2e/testdata/decisions.json go run ./e2e/mockpermit
package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"maps"
	"net/http"
	"os"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/permitio/permit-golang/pkg/models"

	"fleetops/internal/model"
	"fleetops/policy"
)

// The project and environment the API key's scope names; the SDK puts them in every API path.
const (
	orgID      = "e2e-org"
	projectID  = "e2e-project"
	envID      = "e2e-env"
	factsPath  = "/v2/facts/" + projectID + "/" + envID + "/"
	maxRequest = 1 << 20
)

// seededAt stamps the timestamps the SDK's read models require.
var seededAt = time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)

type check struct {
	User struct {
		Key string `json:"key"`
	} `json:"user"`
	Action   string `json:"action"`
	Resource struct {
		Type   string `json:"type"`
		Key    string `json:"key"`
		Tenant string `json:"tenant"`
	} `json:"resource"`
}

// persona is who asks, as the fixture groups the checks: "user @acting-organization".
func (c check) persona() string { return c.User.Key + " @" + c.Resource.Tenant }

// what is what the check asks, as the fixture lists it: "action type:key".
func (c check) what() string { return c.Action + " " + c.Resource.Type + ":" + c.Resource.Key }

type mock struct {
	path     string // the fixture
	upstream string // a real PDP to record from; "" replays the fixture
	client   *http.Client

	mu      sync.Mutex
	allowed map[string]map[string]bool // persona -> what -> true
}

func (m *mock) allows(c check) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.allowed[c.persona()][c.what()]
}

func main() {
	addr := envOr("MOCK_ADDR", "127.0.0.1:7291")
	m := &mock{
		path:     envOr("MOCK_DECISIONS", "e2e/testdata/decisions.json"),
		upstream: strings.TrimRight(os.Getenv("MOCK_PDP_UPSTREAM"), "/"),
		client:   &http.Client{Timeout: 20 * time.Second},
		allowed:  map[string]map[string]bool{},
	}
	if m.upstream == "" {
		data, err := os.ReadFile(m.path)
		if err != nil {
			log.Fatalf("reading the decisions fixture: %v", err)
		}
		var fixture map[string][]string
		if err := json.Unmarshal(data, &fixture); err != nil {
			log.Fatalf("decoding the decisions fixture %s: %v", m.path, err)
		}
		for persona, list := range fixture {
			m.allowed[persona] = map[string]bool{}
			for _, what := range list {
				m.allowed[persona][what] = true
			}
		}
		log.Printf("mock Permit on http://%s, replaying the decisions of %d personas from %s", addr, len(fixture), m.path)
	} else {
		log.Printf("mock Permit on http://%s, recording the decisions of %s into %s", addr, m.upstream, m.path)
	}
	srv := &http.Server{Addr: addr, Handler: m, ReadHeaderTimeout: 10 * time.Second}
	log.Fatal(srv.ListenAndServe())
}

func envOr(name, fallback string) string {
	if v := os.Getenv(name); v != "" {
		return v
	}
	return fallback
}

func (m *mock) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	switch {
	case r.URL.Path == "/healthy":
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	case r.Method == http.MethodPost && (r.URL.Path == "/allowed" || r.URL.Path == "/allowed/bulk"):
		m.decide(w, r)
	case r.Method == http.MethodGet && strings.HasPrefix(r.URL.Path, "/v1/"):
		serveOPA(w, r.URL.Path)
	case r.Method == http.MethodGet && r.URL.Path == "/v2/api-key/scope":
		writeJSON(w, http.StatusOK, map[string]string{"organization_id": orgID, "project_id": projectID, "environment_id": envID})
	case r.Method == http.MethodGet && strings.HasPrefix(r.URL.Path, factsPath):
		serveFacts(w, r)
	default:
		log.Printf("mock Permit: no answer for %s %s", r.Method, r.URL.Path)
		writeJSON(w, http.StatusNotImplemented, map[string]string{"detail": "the e2e mock doesn't serve " + r.Method + " " + r.URL.Path})
	}
}

// decide answers /allowed and /allowed/bulk, from the fixture or, when recording, from the real PDP.
func (m *mock) decide(w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(io.LimitReader(r.Body, maxRequest))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"detail": err.Error()})
		return
	}
	bulk := r.URL.Path == "/allowed/bulk"
	var checks []check
	if bulk {
		err = json.Unmarshal(body, &checks)
	} else {
		checks = make([]check, 1)
		err = json.Unmarshal(body, &checks[0])
	}
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"detail": "decoding the checks: " + err.Error()})
		return
	}
	if m.upstream != "" {
		m.record(w, r, body, checks)
		return
	}

	answers := make([]map[string]any, len(checks))
	for n, c := range checks {
		allow := m.allows(c)
		answers[n] = map[string]any{"allow": allow, "debug": map[string]any{"rbac": map[string]any{"allow": allow}}}
	}
	if bulk {
		writeJSON(w, http.StatusOK, map[string]any{"allow": answers})
		return
	}
	writeJSON(w, http.StatusOK, answers[0])
}

// record sends the checks to the real PDP, saves its decisions and passes its answer back unchanged.
func (m *mock) record(w http.ResponseWriter, r *http.Request, body []byte, checks []check) {
	req, err := http.NewRequest(http.MethodPost, m.upstream+r.URL.Path, bytes.NewReader(body))
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"detail": err.Error()})
		return
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", r.Header.Get("Authorization"))
	res, err := m.client.Do(req)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"detail": "asking the real PDP: " + err.Error()})
		return
	}
	defer res.Body.Close()
	answer, err := io.ReadAll(res.Body)
	if err != nil || res.StatusCode != http.StatusOK {
		writeJSON(w, http.StatusBadGateway, map[string]string{"detail": fmt.Sprintf("the real PDP answered %s (%v)", res.Status, err)})
		return
	}
	type decision struct {
		Allow bool `json:"allow"`
	}
	var allows []decision
	if r.URL.Path == "/allowed/bulk" {
		var out struct {
			Allow []decision `json:"allow"`
		}
		err = json.Unmarshal(answer, &out)
		allows = out.Allow
	} else {
		allows = make([]decision, 1)
		err = json.Unmarshal(answer, &allows[0])
	}
	if err != nil || len(allows) != len(checks) {
		writeJSON(w, http.StatusBadGateway, map[string]string{"detail": fmt.Sprintf("the real PDP's answer doesn't decode: %d answers for %d checks (%v)", len(allows), len(checks), err)})
		return
	}
	m.mu.Lock()
	for n, c := range checks {
		if m.allowed[c.persona()] == nil {
			m.allowed[c.persona()] = map[string]bool{}
		}
		if allows[n].Allow {
			m.allowed[c.persona()][c.what()] = true
		} else {
			delete(m.allowed[c.persona()], c.what())
		}
	}
	err = m.save()
	m.mu.Unlock()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"detail": "writing the fixture: " + err.Error()})
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(answer)
}

// save writes the fixture: personas and their allowed checks, sorted. The caller holds m.mu.
func (m *mock) save() error {
	fixture := map[string][]string{}
	for persona, set := range m.allowed {
		fixture[persona] = slices.Sorted(maps.Keys(set))
	}
	data, err := json.MarshalIndent(fixture, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(m.path, append(data, '\n'), 0o644)
}

// serveOPA answers the app's reads of the PDP's OPA: root.rego and the custom rules, installed as
// `make apply-policy` installs them. Data reads find nothing; only writes, which the test doesn't
// make, read it.
func serveOPA(w http.ResponseWriter, path string) {
	switch path {
	case "/v1/policies/root.rego":
		writeJSON(w, http.StatusOK, map[string]any{"result": map[string]string{"id": "root.rego", "raw": policy.RootAllow}})
	case "/v1/policies/custom/root.rego":
		writeJSON(w, http.StatusOK, map[string]any{"result": map[string]string{"id": "custom/root.rego", "raw": policy.Custom("e2e-mock")}})
	default:
		writeJSON(w, http.StatusOK, map[string]any{})
	}
}

// serveFacts answers the Permit API list reads from the seed. Every list fits on its first page.
func serveFacts(w http.ResponseWriter, r *http.Request) {
	collection := strings.TrimPrefix(r.URL.Path, factsPath)
	firstPage := r.URL.Query().Get("page") == "" || r.URL.Query().Get("page") == "1"
	var items any
	switch collection {
	case "tenants":
		list := []models.TenantRead{}
		for _, t := range model.Tenants {
			list = append(list, *models.NewTenantRead(t.Key, "id-"+t.Key, orgID, projectID, envID, seededAt, seededAt, seededAt, t.Name))
		}
		items = list
	case "resource_instances":
		list := []models.ResourceInstanceRead{}
		for _, i := range model.Instances {
			row := models.NewResourceInstanceRead(i.Key, i.Type, "id-"+i.ID(), orgID, projectID, envID, seededAt, seededAt, "id-"+i.Type)
			row.Tenant = &i.Tenant
			row.Attributes = maps.Clone(i.Attributes)
			list = append(list, *row)
		}
		items = list
	case "relationship_tuples":
		list := []models.RelationshipTupleRead{}
		for _, t := range model.Tuples {
			list = append(list, *models.NewRelationshipTupleRead(t.Subject, t.Relation, t.Object, "id-"+t.Object, t.Tenant,
				"id-"+t.Subject, "id-"+t.Relation, "id-"+t.Object, "id-"+t.Tenant, orgID, projectID, envID, seededAt, seededAt))
		}
		items = list
	case "role_assignments":
		list := []models.RoleAssignmentRead{}
		for n, ra := range model.RoleAssignments {
			row := models.NewRoleAssignmentRead(fmt.Sprintf("ra-%d", n), ra.User, ra.Role, ra.Tenant,
				"id-"+ra.User, "id-"+ra.Role, "id-"+ra.Tenant, orgID, projectID, envID, seededAt)
			if ra.ResourceInstance != "" {
				row.ResourceInstance = &ra.ResourceInstance
			}
			list = append(list, *row)
		}
		items = list
	case "users":
		list := []models.UserRead{}
		for _, u := range model.Users {
			row := models.NewUserRead(u.Key, "id-"+u.Key, orgID, projectID, envID)
			row.Attributes = map[string]any{"home_tenant": u.HomeTenant, "certifications": u.Certifications}
			list = append(list, *row)
		}
		if !firstPage {
			list = []models.UserRead{}
		}
		writeJSON(w, http.StatusOK, models.NewPaginatedResultUserRead(list, int32(len(list))))
		return
	default:
		writeJSON(w, http.StatusNotImplemented, map[string]string{"detail": "the e2e mock doesn't list " + collection})
		return
	}
	if !firstPage {
		items = []any{}
	}
	writeJSON(w, http.StatusOK, items)
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(v); err != nil {
		log.Printf("mock Permit: writing the answer: %v", err)
	}
}
