package permit.generated.conditionset

import future.keywords.in

import data.permit.generated.abac.utils.attributes

default userset_finance_5fteam = false

userset_finance_5fteam {
	attributes.user.department == "finance"
}
