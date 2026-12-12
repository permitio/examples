# The policy the four approaches share: the visit, diagnosis and practitioner resources, the
# resource sets and rules the condition-based approaches use (ABAC), and the bool_mark graph the
# relationship-based approach uses (ReBAC). The Compose `setup` service applies it; see README.md.
#
# Some keys keep the original repository's spelling (`non_consealed_*`): the custom Rego in
# policies/custom.rego and the blog post refer to them by these names.
terraform {
  required_version = ">= 1.5.0"
  required_providers {
    permitio = {
      source  = "permitio/permit-io"
      version = "0.0.27"
    }
  }
  # setup/setup.sh passes the state file's path with -backend-config.
  backend "local" {}
}

variable "permit_api_key" {
  type        = string
  description = "An environment API key from Permit"
  sensitive   = true
}

variable "permit_api_url" {
  type        = string
  description = "The Permit API URL"
  default     = "https://api.permit.io"
}

provider "permitio" {
  api_url = var.permit_api_url
  api_key = var.permit_api_key
}

resource "permitio_resource" "visit" {
  name        = "Visit"
  description = "Visit"
  key         = "visit"
  actions = {
    "read" = {
      name = "Read"
    }
  }
  attributes = {
    "diagnosis" = {
      name = "Diagnosis"
      type = "array"
    }
    practitioner_id = {
      name = "Practitioner"
      type = "string"
    }
    concealed = {
      name = "Concealed"
      type = "bool"
    }
    appointment_id = {
      name = "Appointment"
      type = "string"
    }
  }
}

resource "permitio_resource" "diagnosis" {
  name        = "Diagnosis"
  description = "Diagnosis"
  key         = "diagnosis"
  actions = {
    "read" = {
      name = "Read"
    }
  }
  attributes = {
    "concealment" = {
      name = "Concealment"
      type = "bool"
    }
  }
}

resource "permitio_resource" "practitioner" {
  name        = "Practitioner"
  description = "Practitioner"
  key         = "practitioner"
  actions = {
    "read" = {
      name = "Read"
    }
  }
  attributes = {
    "is_advertised" = {
      name = "Advertised"
      type = "bool"
    }
  }
}

resource "permitio_resource_set" "non_consealed_diagnosis" {
  name     = "Non Concealed Diagnosis"
  key      = "non_consealed_diagnosis"
  resource = permitio_resource.diagnosis.key
  conditions = jsonencode({
    "allOf" : [
      {
        "allOf" : [
          { "resource.concealment" : { "equals" : false } },
        ],
      },
    ],
  })
}

# The appointment_id condition keeps this set from matching the checks of the custom Rego and
# foreign-key approaches, which send an empty appointment_id (see src/checks.ts).
resource "permitio_resource_set" "non_consealed_visit" {
  name     = "Non Concealed Visit"
  key      = "non_consealed_visit"
  resource = permitio_resource.visit.key
  conditions = jsonencode({
    "allOf" : [
      {
        "allOf" : [
          { "resource.concealed" : { "equals" : false } },
          { "resource.appointment_id" : { "not-equals" : "" } }
        ],
      },
    ],
  })
}

resource "permitio_resource_set" "advertised_practitioner" {
  name     = "Advertised Practitioner"
  key      = "advertised_practitioner"
  resource = permitio_resource.practitioner.key
  conditions = jsonencode({
    "allOf" : [
      {
        "allOf" : [
          { "resource.is_advertised" : { "equals" : true } },
        ],
      },
    ],
  })
}

# The foreign-key approach: one set that follows practitioner_id and every diagnosis key to the
# synced practitioner and diagnosis instances. Its rule is created only while that approach runs
# (src/sync.ts), so that it does not answer the other approaches' checks.
resource "permitio_resource_set" "allowed_visit" {
  name     = "Allowed Visit"
  key      = "allowed_visit"
  resource = permitio_resource.visit.key
  conditions = jsonencode({
    "allOf" : [
      { "resource.concealed" : { "equals" : false } },
      { "resource.practitioner_id" : {
        "object_match" : {
          "match" : {
            "is_advertised" : { "equals" : true }
          },
          "fk_resource_type" : permitio_resource.practitioner.key,
        }
      } },
      {
        "resource.diagnosis" : {
          "all_match" : {
            "match" : {
              "concealment" : { "equals" : false }
            },
            "fk_resource_type" : permitio_resource.diagnosis.key,
          }
        }
      },
    ],
  })
}

resource "permitio_role" "user" {
  key         = "user"
  name        = "User"
  description = "Application user"
  permissions = []
  depends_on = [
    permitio_resource.visit,
    permitio_resource.diagnosis,
    permitio_resource.practitioner,
  ]
}

# A role's users form a user set keyed `__autogen_<role key>`. Permit stores a rule given the
# role's key under that key, and the provider reads a rule back by the key written here, so these
# rules name the user set itself; with the role's key, every apply would create them again.
resource "permitio_condition_set_rule" "allow_non_concealed_diagnosis" {
  user_set     = "__autogen_${permitio_role.user.key}"
  resource_set = permitio_resource_set.non_consealed_diagnosis.key
  permission   = "diagnosis:read"
}

resource "permitio_condition_set_rule" "allow_non_concealed_visit" {
  user_set     = "__autogen_${permitio_role.user.key}"
  resource_set = permitio_resource_set.non_consealed_visit.key
  permission   = "visit:read"
}

resource "permitio_condition_set_rule" "allow_advertised_practitioner" {
  user_set     = "__autogen_${permitio_role.user.key}"
  resource_set = permitio_resource_set.advertised_practitioner.key
  permission   = "practitioner:read"
}

# The relationship-based approach. A single bool_mark instance stands for "allowed": the user gets
# allowed_user on it, and it is linked to every visit, diagnosis and practitioner that passes its
# own condition. A visit is allowed when the user ends up with all three visit roles below.
resource "permitio_resource" "bool_mark" {
  name        = "Bool Mark"
  description = "Bool Mark"
  key         = "bool_mark"
  actions = {
    "read" = {
      name = "Read"
    }
  }
  attributes = {
    "mark" = {
      name = "Mark"
      type = "bool"
    }
  }
}

resource "permitio_role" "allowed_user" {
  key         = "allowed_user"
  name        = "Allowed User"
  resource    = permitio_resource.bool_mark.key
  permissions = []
}

resource "permitio_role" "visit_user" {
  key         = "visit_user"
  name        = "Allowed Visit User"
  resource    = permitio_resource.visit.key
  permissions = ["read"]
}

resource "permitio_role" "diagnosis_user" {
  key         = "diagnosis_user"
  name        = "Allowed Diagnosis User"
  resource    = permitio_resource.diagnosis.key
  permissions = []
}

resource "permitio_role" "practitioner_user" {
  key         = "practitioner_user"
  name        = "Allowed Practitioner User"
  resource    = permitio_resource.practitioner.key
  permissions = []
}

resource "permitio_role" "diagnosis_visit_user" {
  key         = "diagnosis_visit_user"
  name        = "Allowed Diagnosis and Visit User"
  resource    = permitio_resource.visit.key
  permissions = ["read"]
}

resource "permitio_role" "practitioner_visit_user" {
  key         = "practitioner_visit_user"
  name        = "Allowed Practitioner and Visit User"
  resource    = permitio_resource.visit.key
  permissions = ["read"]
}

resource "permitio_relation" "bool_mark_visit" {
  key              = "non_concealed_visit"
  name             = "Visit in not concealed"
  subject_resource = permitio_resource.bool_mark.key
  object_resource  = permitio_resource.visit.key
}

resource "permitio_relation" "bool_mark_diagnosis" {
  key              = "non_concealed_diagnosis"
  name             = "Diagnosis in not concealed"
  subject_resource = permitio_resource.bool_mark.key
  object_resource  = permitio_resource.diagnosis.key
}

resource "permitio_relation" "bool_mark_practitioner" {
  key              = "advertised_practitioner"
  name             = "Practitioner is advertised"
  subject_resource = permitio_resource.bool_mark.key
  object_resource  = permitio_resource.practitioner.key
}

resource "permitio_relation" "visit_diagnosis" {
  key              = "part"
  name             = "Visit's Diagnosis"
  subject_resource = permitio_resource.diagnosis.key
  object_resource  = permitio_resource.visit.key
}

resource "permitio_relation" "visit_practitioner" {
  key              = "owner"
  name             = "Visit's Practitioner"
  subject_resource = permitio_resource.practitioner.key
  object_resource  = permitio_resource.visit.key
}

resource "permitio_role_derivation" "allowed_user_visit_user" {
  role        = permitio_role.allowed_user.key
  on_resource = permitio_resource.bool_mark.key
  to_role     = permitio_role.visit_user.key
  resource    = permitio_resource.visit.key
  linked_by   = permitio_relation.bool_mark_visit.key
}

resource "permitio_role_derivation" "allowed_user_diagnosis_user" {
  role        = permitio_role.allowed_user.key
  on_resource = permitio_resource.bool_mark.key
  to_role     = permitio_role.diagnosis_user.key
  resource    = permitio_resource.diagnosis.key
  linked_by   = permitio_relation.bool_mark_diagnosis.key
}

resource "permitio_role_derivation" "allowed_user_practitioner_user" {
  role        = permitio_role.allowed_user.key
  on_resource = permitio_resource.bool_mark.key
  to_role     = permitio_role.practitioner_user.key
  resource    = permitio_resource.practitioner.key
  linked_by   = permitio_relation.bool_mark_practitioner.key
}

resource "permitio_role_derivation" "diagnosis_user_diagnosis_visit_user" {
  role        = permitio_role.diagnosis_user.key
  on_resource = permitio_resource.diagnosis.key
  to_role     = permitio_role.diagnosis_visit_user.key
  resource    = permitio_resource.visit.key
  linked_by   = permitio_relation.visit_diagnosis.key
}

resource "permitio_role_derivation" "practitioner_user_practitioner_visit_user" {
  role        = permitio_role.practitioner_user.key
  on_resource = permitio_resource.practitioner.key
  to_role     = permitio_role.practitioner_visit_user.key
  resource    = permitio_resource.visit.key
  linked_by   = permitio_relation.visit_practitioner.key
}
