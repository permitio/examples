package permit.generated.conditionset

import future.keywords.in

import data.permit.generated.abac.utils.attributes

default resourceset_high_5fvalue_5fdocuments = false

resourceset_high_5fvalue_5fdocuments {
	attributes.resource.amount > 10000
	attributes.resource.type == "document"
}
