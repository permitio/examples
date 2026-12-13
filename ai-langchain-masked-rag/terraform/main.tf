# The example's policy: two resource types with one action per access level, the product rules
# (ABAC), and the product and document roles (ReBAC). The setup (`python -m app.setup`, or the
# Compose `setup` service) applies it, then writes the users, records and role assignments.
terraform {
  required_version = ">= 1.5.0"
  required_providers {
    permitio = {
      source  = "permitio/permit-io"
      version = "0.0.27"
    }
  }
  # The setup passes the state file's path with -backend-config.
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

# Each grant in this file names one of the three view actions: the access level it gives. The app
# asks for all three and uses the highest one allowed.
locals {
  level_actions = {
    "view_name" = {
      name        = "View name"
      description = "See that the record exists"
    }
    "view_masked" = {
      name        = "View masked"
      description = "See the record without its confidential fields"
    }
    "view_full" = {
      name        = "View full"
      description = "See every field"
    }
  }
}

# Resources

resource "permitio_resource" "product" {
  key         = "product"
  name        = "Product"
  description = "A toy in the catalog"
  actions     = local.level_actions
  attributes = {
    "line" = {
      name        = "Line"
      type        = "string"
      description = "The product line: plush, kites or games"
    }
    "stage" = {
      name        = "Stage"
      type        = "string"
      description = "released, announced or unreleased"
    }
  }
}

resource "permitio_resource" "document" {
  key         = "document"
  name        = "Document"
  description = "A design brief, costing sheet or test report about one product"
  actions = merge(local.level_actions, {
    "share" = { name = "Share", description = "Give another user access to this document" }
  })
}

# User attributes

resource "permitio_user_attribute" "department" {
  key         = "department"
  type        = "string"
  description = "sales, design or finance"
}

resource "permitio_user_attribute" "lines" {
  key         = "lines"
  type        = "array"
  description = "The product lines the user works on"
}

resource "permitio_user_attribute" "employment" {
  key         = "employment"
  type        = "string"
  description = "employee or contractor"
}

# ABAC on products: who the user is (user sets) and what the product is (resource sets)

resource "permitio_user_set" "finance_team" {
  key        = "finance_team"
  name       = "Finance team"
  conditions = jsonencode({ allOf = [{ "user.department" = { equals = "finance" } }] })
  depends_on = [permitio_user_attribute.department]
}

resource "permitio_user_set" "employees" {
  key        = "employees"
  name       = "Employees"
  conditions = jsonencode({ allOf = [{ "user.employment" = { equals = "employee" } }] })
  depends_on = [permitio_user_attribute.employment]
}

resource "permitio_user_set" "contractors" {
  key        = "contractors"
  name       = "Contractors"
  conditions = jsonencode({ allOf = [{ "user.employment" = { equals = "contractor" } }] })
  depends_on = [permitio_user_attribute.employment]
}

# A user attribute compared with an attribute of the product being checked.
resource "permitio_user_set" "line_members" {
  key  = "line_members"
  name = "Members of the product's line"
  conditions = jsonencode({
    allOf = [{ "user.lines" = { array_contains = { ref = "resource.line" } } }]
  })
  depends_on = [permitio_user_attribute.lines, permitio_resource.product]
}

resource "permitio_resource_set" "stage" {
  for_each   = toset(["released", "announced", "unreleased"])
  key        = "${each.key}_products"
  name       = "${title(each.key)} products"
  resource   = permitio_resource.product.key
  conditions = jsonencode({ allOf = [{ "resource.stage" = { equals = each.key } }] })
}

# Read each entry as "this user set gets this level on products at this stage". A user set and
# stage with no entry grants nothing.
locals {
  product_rules = {
    finance_team = { released = "view_full", announced = "view_full", unreleased = "view_full" }
    employees    = { released = "view_masked", announced = "view_masked", unreleased = "view_name" }
    line_members = { unreleased = "view_masked" }
    contractors  = { released = "view_masked", announced = "view_name" }
  }
  user_sets = {
    finance_team = permitio_user_set.finance_team.key
    employees    = permitio_user_set.employees.key
    line_members = permitio_user_set.line_members.key
    contractors  = permitio_user_set.contractors.key
  }
  product_rule_list = merge([
    for user_set, stages in local.product_rules : {
      for stage, action in stages : "${user_set}_${stage}" => {
        user_set = local.user_sets[user_set]
        stage    = stage
        action   = action
      }
    }
  ]...)
}

resource "permitio_condition_set_rule" "product" {
  for_each     = local.product_rule_list
  user_set     = each.value.user_set
  resource_set = permitio_resource_set.stage[each.value.stage].key
  permission   = "product:${each.value.action}"
}

# ReBAC: roles on one product or one document. Each role grants one level.

resource "permitio_role" "product_lead" {
  key         = "lead"
  name        = "Lead"
  description = "Leads this product"
  resource    = permitio_resource.product.key
  permissions = ["view_full"]
}

resource "permitio_role" "product_collaborator" {
  key         = "collaborator"
  name        = "Collaborator"
  description = "Works on this product from outside the company"
  resource    = permitio_resource.product.key
  permissions = ["view_masked"]
}

resource "permitio_role" "document_owner" {
  key         = "owner"
  name        = "Owner"
  description = "Reads this document in full and shares it"
  resource    = permitio_resource.document.key
  permissions = ["view_full", "share"]
}

resource "permitio_role" "document_full_reader" {
  key         = "full_reader"
  name        = "Full reader"
  description = "Reads this document in full"
  resource    = permitio_resource.document.key
  permissions = ["view_full"]
}

resource "permitio_role" "document_summary_reader" {
  key         = "summary_reader"
  name        = "Summary reader"
  description = "Reads this document's summary, not its body"
  resource    = permitio_resource.document.key
  permissions = ["view_masked"]
}

resource "permitio_role" "document_title_reader" {
  key         = "title_reader"
  name        = "Title reader"
  description = "Sees that this document exists"
  resource    = permitio_resource.document.key
  permissions = ["view_name"]
}

# product:<key> is the parent of each of its documents.
resource "permitio_relation" "parent" {
  key              = "parent"
  name             = "Parent"
  subject_resource = permitio_resource.product.key
  object_resource  = permitio_resource.document.key
}

# The lead of a product owns its documents.
resource "permitio_role_derivation" "lead_owns_documents" {
  role        = permitio_role.product_lead.key
  on_resource = permitio_resource.product.key
  to_role     = permitio_role.document_owner.key
  resource    = permitio_resource.document.key
  linked_by   = permitio_relation.parent.key
}

# A collaborator on a product sees the titles of its documents.
resource "permitio_role_derivation" "collaborator_sees_titles" {
  role        = permitio_role.product_collaborator.key
  on_resource = permitio_resource.product.key
  to_role     = permitio_role.document_title_reader.key
  resource    = permitio_resource.document.key
  linked_by   = permitio_relation.parent.key
}
