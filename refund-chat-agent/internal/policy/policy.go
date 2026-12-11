// Package policy is the refund policy: its numbers, and the Permit objects that hold it.
//
// A claims agent may refund up to a limit of its own, by the customer's region. Over it, an exception
// may go up to the region's hard cap, for a customer verified by voice. A region without numbers here
// gets no rule in Permit, so every refund there is denied.
package policy

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"reflect"
	"strings"
	"time"

	"refundagent/internal/permitpdp"
)

// What the policy is about in Permit.
const (
	ResourceType    = "refund"
	ActionIssue     = "issue"
	ActionException = "issue_exception"
	AgentRole       = "claims_agent"
	AgentUser       = "claims-agent" // the Permit user the claims server asks the PDP about
	Tenant          = "default"
)

// Region is one region's numbers, in whole US dollars.
type Region struct {
	Name       string
	AgentLimit int // what the agent may refund on its own
	HardCap    int // what an exception may refund
}

// Regions are the regions refunds are allowed in. APAC is left out on purpose: scenario 2's customer
// lives there.
var Regions = []Region{{"US", 500, 2000}, {"EU", 300, 1000}}

// Allows answers as the PDP does with this policy loaded, for tests without one.
func Allows(action, region, verification string, amount int) bool {
	for _, r := range Regions {
		if r.Name != region {
			continue
		}
		switch action {
		case ActionIssue:
			return amount <= r.AgentLimit
		case ActionException:
			return amount <= r.HardCap && verification == "voice"
		}
	}
	return false
}

// API is Permit's REST API, with an environment's key.
type API struct {
	URL string
	Key permitpdp.Secret
}

// Apply makes the environment's refund policy match this package, and reports each object on out. It
// creates what is missing and updates a resource set whose conditions differ, so it can run again. It
// returns how many objects it changed.
func (a API) Apply(ctx context.Context, out io.Writer) (int, error) {
	var scope struct {
		Project     string `json:"project_id"`
		Environment string `json:"environment_id"`
	}
	if err := a.read(ctx, "/v2/api-key/scope", &scope); err != nil {
		return 0, fmt.Errorf("read which environment the API key belongs to: %w", err)
	}
	if scope.Project == "" || scope.Environment == "" {
		return 0, fmt.Errorf("the API key is not an environment's key: create one for the environment in Permit, under Settings, API keys")
	}
	in := url.PathEscape(scope.Project) + "/" + url.PathEscape(scope.Environment)
	w := &writer{api: a, out: out, schema: "/v2/schema/" + in, facts: "/v2/facts/" + in}
	fmt.Fprintf(out, "Permit project %s, environment %s\n", scope.Project, scope.Environment)

	if err := w.object(ctx, "resource refund", w.schema+"/resources", ResourceType, refund, ""); err != nil {
		return w.changes, err
	}
	role := map[string]any{"key": AgentRole, "name": "Claims agent", "permissions": []string{},
		"description": "Refunds up to its own limit, and as an exception up to the hard cap for a voice-verified customer."}
	if err := w.object(ctx, "role "+AgentRole, w.schema+"/roles", AgentRole, role, ""); err != nil {
		return w.changes, err
	}
	for _, r := range Regions {
		lower := strings.ToLower(r.Name)
		limit := map[string]any{"key": "refund_" + lower + "_agent_limit", "type": "resourceset", "resource_id": ResourceType,
			"name":        r.Name + " refunds within the agent's limit",
			"description": fmt.Sprintf("A refund of at most $%d for a customer in the %s", r.AgentLimit, r.Name),
			"conditions":  conditions(r.Name, r.AgentLimit)}
		exception := map[string]any{"key": "refund_" + lower + "_exception", "type": "resourceset", "resource_id": ResourceType,
			"name":        r.Name + " exceptions, voice-verified",
			"description": fmt.Sprintf("A refund of at most $%d (the hard cap) for a customer in the %s verified by voice", r.HardCap, r.Name),
			"conditions":  conditions(r.Name, r.HardCap, condition("verification", "equals", "voice"))}
		for _, s := range []struct {
			set    map[string]any
			action string
		}{{limit, ActionIssue}, {exception, ActionException}} {
			key := s.set["key"].(string)
			if err := w.object(ctx, "resource set "+key, w.schema+"/condition_sets", key, s.set, "conditions"); err != nil {
				return w.changes, err
			}
			if err := w.rule(ctx, s.action, key); err != nil {
				return w.changes, err
			}
		}
	}
	user := map[string]any{"key": AgentUser, "first_name": "Claims", "last_name": "Agent", "attributes": map[string]any{}}
	if err := w.object(ctx, "user "+AgentUser, w.facts+"/users", AgentUser, user, ""); err != nil {
		return w.changes, err
	}
	assignment := map[string]any{"user": AgentUser, "role": AgentRole, "tenant": Tenant}
	err := w.listed(ctx, "role assignment "+AgentUser+" is "+AgentRole, w.facts+"/role_assignments",
		url.Values{"user": {AgentUser}, "role": {AgentRole}, "tenant": {Tenant}}, assignment)
	return w.changes, err
}

// refund is the resource type.
var refund = map[string]any{
	"key": ResourceType, "name": "Refund", "description": "A refund on a customer's claim",
	"actions": map[string]any{
		ActionIssue:     map[string]any{"name": "Issue refund", "description": "A refund within what a claims agent may issue on its own"},
		ActionException: map[string]any{"name": "Issue refund as an exception", "description": "A refund over the agent's limit, up to the hard cap, which a supervisor approves first"},
	},
	"attributes": map[string]any{
		"amount":       map[string]any{"type": "number", "description": "The refund in whole US dollars, as the agent asked for it"},
		"region":       map[string]any{"type": "string", "description": "The customer's region on record: US, EU or APAC"},
		"verification": map[string]any{"type": "string", "description": "How the customer was verified: otp or voice"},
	},
}

func condition(attribute, operator string, value any) map[string]any {
	return map[string]any{"resource." + attribute: map[string]any{operator: value}}
}

// conditions match a refund for region of at most limit, and more.
func conditions(region string, limit int, more ...map[string]any) map[string]any {
	all := append([]map[string]any{condition("region", "equals", region), condition("amount", "less-than-equals", limit)}, more...)
	return map[string]any{"allOf": []any{map[string]any{"allOf": all}}}
}

// writer writes the policy's objects, and counts what it changed.
type writer struct {
	api           API
	out           io.Writer
	schema, facts string
	changes       int
}

// object creates the object key in collection unless it is there. When it is there and its field
// differs from want's, the field is updated ("" compares nothing).
func (w *writer) object(ctx context.Context, what, collection, key string, want map[string]any, field string) error {
	path := collection + "/" + url.PathEscape(key)
	var have map[string]any
	status, err := w.api.call(ctx, http.MethodGet, path, nil, &have)
	switch {
	case err != nil && status != http.StatusNotFound:
		return fmt.Errorf("%s: %w", what, err)
	case status == http.StatusNotFound:
		return w.write(ctx, what, http.MethodPost, collection, want, "created")
	case key == ResourceType && !hasRefundSchema(have):
		return fmt.Errorf("%s: the environment has another resource type with this key; use an environment without one", what)
	case isAnotherSet(have):
		return fmt.Errorf("%s: the environment has another set with this key; use an environment without one", what)
	case field != "" && !sameJSON(have[field], want[field]):
		return w.write(ctx, what, http.MethodPatch, path, map[string]any{field: want[field], "name": want["name"], "description": want["description"]}, "updated")
	}
	fmt.Fprintf(w.out, "  %s: in place\n", what)
	return nil
}

// isAnotherSet reports whether have is a user set, or a resource set on a type other than refund. Its
// resource_id is the type's ID, so the key is read from the type that comes with it.
func isAnotherSet(have map[string]any) bool {
	resource, _ := have["resource"].(map[string]any)
	key, _ := resource["key"].(string)
	return have["type"] == "userset" || key != "" && key != ResourceType
}

// hasRefundSchema reports whether a resource type has the refund's actions, and its attributes with
// their types.
func hasRefundSchema(have map[string]any) bool {
	actions, _ := have["actions"].(map[string]any)
	for key := range refund["actions"].(map[string]any) {
		if _, ok := actions[key]; !ok {
			return false
		}
	}
	attributes, _ := have["attributes"].(map[string]any)
	for key, want := range refund["attributes"].(map[string]any) {
		got, _ := attributes[key].(map[string]any)
		if got["type"] != want.(map[string]any)["type"] {
			return false
		}
	}
	return true
}

// rule lets the claims agent's role perform action on the refunds in set.
func (w *writer) rule(ctx context.Context, action, set string) error {
	permission := ResourceType + ":" + action
	// Permit lists a role's rules under the user set it generates for the role.
	return w.listed(ctx, "rule "+AgentRole+" may "+permission+" on "+set, w.facts+"/set_rules",
		url.Values{"user_set": {"__autogen_" + AgentRole}, "permission": {permission}, "resource_set": {set}},
		map[string]any{"user_set": AgentRole, "permission": permission, "resource_set": set, "is_role": true})
}

// listed creates want in collection unless a list with the filter finds it.
func (w *writer) listed(ctx context.Context, what, collection string, filter url.Values, want map[string]any) error {
	var answer json.RawMessage
	if err := w.api.read(ctx, collection+"?"+filter.Encode(), &answer); err != nil {
		return fmt.Errorf("%s: %w", what, err)
	}
	// Permit answers a list bare, or under data.
	var items []json.RawMessage
	if json.Unmarshal(answer, &items) != nil {
		var page struct {
			Data []json.RawMessage `json:"data"`
		}
		if err := json.Unmarshal(answer, &page); err != nil {
			return fmt.Errorf("%s: read the list: %w", what, err)
		}
		items = page.Data
	}
	if len(items) > 0 {
		fmt.Fprintf(w.out, "  %s: in place\n", what)
		return nil
	}
	return w.write(ctx, what, http.MethodPost, collection, want, "created")
}

func (w *writer) write(ctx context.Context, what, method, path string, body any, done string) error {
	if _, err := w.api.call(ctx, method, path, body, nil); err != nil {
		return fmt.Errorf("%s: %w", what, err)
	}
	w.changes++
	fmt.Fprintf(w.out, "  %s: %s\n", what, done)
	return nil
}

// sameJSON reports whether a, read from JSON, is what b encodes to.
func sameJSON(a, b any) bool {
	raw, err := json.Marshal(b)
	if err != nil {
		return false
	}
	var decoded any
	return json.Unmarshal(raw, &decoded) == nil && reflect.DeepEqual(a, decoded)
}

func (a API) read(ctx context.Context, path string, out any) error {
	_, err := a.call(ctx, http.MethodGet, path, nil, out)
	return err
}

// client follows no redirect, so the key reaches no host but the one in .env.
var client = &http.Client{Timeout: 30 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

// call makes one API call. It returns the status (0 when there was no answer), and an error for any
// status but 2xx.
func (a API) call(ctx context.Context, method, path string, body, out any) (int, error) {
	var payload io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return 0, err
		}
		payload = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, a.URL+path, payload)
	if err != nil {
		return 0, err
	}
	req.Header.Set("Authorization", "Bearer "+string(a.Key))
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := client.Do(req)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()
	b, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return resp.StatusCode, err
	}
	if resp.StatusCode/100 != 2 {
		return resp.StatusCode, fmt.Errorf("the Permit API answered HTTP %d: %.300s", resp.StatusCode, strings.TrimSpace(a.Key.Scrub(string(b))))
	}
	if out != nil {
		if err := json.Unmarshal(b, out); err != nil {
			return resp.StatusCode, fmt.Errorf("read Permit's answer: %w", err)
		}
	}
	return resp.StatusCode, nil
}
