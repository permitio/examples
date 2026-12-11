# Asks the exported policy (policy/) and data (data/data.json) the questions in src/model.ts's
# EXPECTED_DECISIONS, the same ones the export asked the PDP before it saved them.
#
#   opa test --v0-compatible --capabilities capabilities/pdp.json policy/ data/ test/
#
# ReBAC roles come from permit_rebac.roles, a function built into the PDP's OPA that plain OPA does
# not have: the tests replace it with one that finds no ReBAC roles, since this policy has none.
package permit.tests

import rego.v1

no_rebac_roles(_) := {"roles": [], "debugger": {}}

decide(user, action, document) := result if {
	result := data.permit.root.allow with input as {
		"user": {"key": user},
		"action": action,
		"resource": {"type": "document", "tenant": "default", "attributes": document},
	}
		with permit_rebac.roles as no_rebac_roles
}

sources(user, action, document) := result if {
	result := data.permit.root.allowing_sources with input as {
		"user": {"key": user},
		"action": action,
		"resource": {"type": "document", "tenant": "default", "attributes": document},
	}
		with permit_rebac.roles as no_rebac_roles
}

draft := {"status": "draft", "amount": 500}

final := {"status": "final", "amount": 500}

high_value := {"status": "in_review", "amount": 25000}

test_viewer_reads if {
	decide("alice@example.com", "read", final)
	sources("alice@example.com", "read", final) == {"rbac"}
}

test_finance_team_updates_drafts if {
	decide("alice@example.com", "update", draft)
	sources("alice@example.com", "update", draft) == {"abac"}
}

test_viewer_cannot_update_final_documents if {
	not decide("alice@example.com", "update", final)
}

test_junior_cannot_approve if {
	not decide("alice@example.com", "approve", high_value)
}

test_editor_updates if {
	decide("bob@example.com", "update", final)
}

test_senior_staff_approves_high_value_documents if {
	decide("bob@example.com", "approve", high_value)
	sources("bob@example.com", "approve", high_value) == {"abac"}
}

test_senior_staff_cannot_approve_small_amounts if {
	not decide("bob@example.com", "approve", draft)
}

test_editor_cannot_delete if {
	not decide("bob@example.com", "delete", draft)
}

test_admin_deletes if {
	decide("carol@example.com", "delete", final)
}

test_unknown_user_is_denied if {
	not decide("unknown@example.com", "read", final)
}

# The attributes in a check win over those Permit stores: a level 5 in the input makes alice senior.
test_input_attributes_override_stored_ones if {
	result := data.permit.root.allow with input as {
		"user": {"key": "alice@example.com", "attributes": {"level": 5}},
		"action": "approve",
		"resource": {"type": "document", "tenant": "default", "attributes": high_value},
	}
		with permit_rebac.roles as no_rebac_roles
	result
}
