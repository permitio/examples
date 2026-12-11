package permit.generated.conditionset

import future.keywords.in

import data.permit.generated.abac.utils.attributes

default resourceset_draft_5fdocuments = false

resourceset_draft_5fdocuments {
	attributes.resource.status == "draft"
	attributes.resource.type == "document"
}
