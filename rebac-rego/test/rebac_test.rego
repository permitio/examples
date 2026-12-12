package app.rebac_test

import data.app.rebac

allowed(user, action, resource) if {
	rebac.allow with input as {"user": user, "action": action, "resource": resource}
}

# The post's question: sally is admin of team:rnd, the parent of gateway-config.yaml.
test_team_admin_edits_team_file if {
	allowed("sally", "edit", "file:gateway-config.yaml")
}

test_team_admin_edits_team if {
	allowed("sally", "edit", "team:rnd")
}

test_organization_viewer_views_other_team_file if {
	allowed("sally", "view", "file:logo.psd")
}

test_organization_viewer_cannot_edit_other_team_file if {
	not allowed("sally", "edit", "file:logo.psd")
}

test_team_admin_cannot_edit_organization if {
	not allowed("sally", "edit", "organization:acme")
}

test_file_admin_edits_that_file if {
	allowed("tim", "edit", "file:logo.psd")
}

test_file_admin_cannot_edit_sibling_file if {
	not allowed("tim", "edit", "file:website.js")
}

test_team_viewer_views_team_file if {
	allowed("tim", "view", "file:blog-1.pdf")
}

test_organization_viewer_views_every_file if {
	rnd_files := {"file:backend-readme.md", "file:frontend-readme.md", "file:gateway-config.yaml"}
	every file in rnd_files {
		allowed("tim", "view", file)
	}
}

test_viewer_cannot_edit_team if {
	not allowed("tim", "edit", "team:marketing")
}

test_organization_viewer_needs_an_organization_assignment if {
	users := [{"id": "tim", "assignments": [{"resource": "team:marketing", "role": "viewer"}]}]
	not allowed("tim", "view", "file:gateway-config.yaml")
		with data.users as users
}

test_unknown_user_is_denied if {
	not allowed("mallory", "view", "file:logo.psd")
}

test_ungranted_action_is_denied if {
	not allowed("sally", "delete", "file:gateway-config.yaml")
}

test_unknown_resource_is_denied if {
	not allowed("sally", "view", "file:missing.txt")
}

test_unknown_role_is_denied if {
	users := [{"id": "sally", "assignments": [{"resource": "organization:acme", "role": "owner"}]}]
	not allowed("sally", "view", "file:logo.psd")
		with data.users as users
}

test_empty_input_is_denied if {
	not rebac.allow with input as {}
}

test_graph_points_each_node_to_its_parent if {
	rebac.full_graph["file:logo.psd"] == ["team:marketing"]
	rebac.full_graph["team:rnd"] == ["organization:acme"]
	rebac.full_graph["organization:acme"] == [null]
	count(rebac.full_graph) == 9
}

test_allowing_assignments_names_the_granting_assignment if {
	check := {"user": "sally", "action": "edit", "resource": "file:gateway-config.yaml"}
	assignments := rebac.allowing_assignments with input as check
	assignments == {{"resource": "team:rnd", "role": "admin"}}
}
