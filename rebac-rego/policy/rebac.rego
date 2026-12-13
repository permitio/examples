package app.rebac

# The files, teams and organizations in data/, keyed by "<type>:<id>".
files[id] := file_instance if {
	some file_instance in data.files
	id := sprintf("file:%s", [file_instance.id])
}

teams[id] := team_instance if {
	some team_instance in data.teams
	id := sprintf("team:%s", [team_instance.id])
}

organizations[id] := organization_instance if {
	some organization_instance in data.organizations
	id := sprintf("organization:%s", [organization_instance.id])
}

# The relationship graph: each file, team and organization points to its parent.
full_graph[subject] := ref_object if {
	some subject, object_instance in object.union_n([files, teams, organizations])

	# An organization has no parent_id, so its edge is [null], which reaches nothing.
	ref_object := [object.get(object_instance, "parent_id", null)]
}

users[id] := user if {
	some user in data.users
	id := user.id
}

input_user := users[input.user]

# The input user's role assignments that allow the input action on the input resource.
allowing_assignments contains assignment if {
	some assignment in input_user.assignments

	# The assignment's role grants the action.
	input.action in data.roles[assignment.role].grants

	# The assignment's resource is the input resource or one of its ancestors.
	assignment.resource in graph.reachable(full_graph, {input.resource})
}

default allow := false

allow if count(allowing_assignments) > 0
