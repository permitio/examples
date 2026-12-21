package permit.generated.conditionset

import future.keywords.in

import data.permit.generated.abac.utils.attributes

default userset_senior_5fstaff = false

userset_senior_5fstaff {
	attributes.user.level >= 3
}
