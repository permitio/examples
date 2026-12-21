# The example's policy: two resources, three roles, the attribute rules (ABAC) and the
# design-to-comment relation (ReBAC). The setup (`python -m app.setup`, or the Compose `setup`
# service) applies it; you can also apply it yourself with `terraform apply`.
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

# Resources

resource "permitio_resource" "design" {
  key         = "design"
  name        = "Design"
  description = "A UI design"
  actions = {
    "create" = { name = "Create" }
    "read"   = { name = "Read" }
    "edit"   = { name = "Edit" }
    "delete" = { name = "Delete" }
  }
  attributes = {
    "creator" = {
      name        = "Creator"
      type        = "string"
      description = "The key of the user who created the design"
    }
  }
}

resource "permitio_resource" "comment" {
  key         = "comment"
  name        = "Comment"
  description = "A comment on a design"
  actions = {
    "create" = { name = "Create" }
    "read"   = { name = "Read" }
    "edit"   = { name = "Edit" }
    "delete" = { name = "Delete" }
  }
  attributes = {
    "author" = {
      name        = "Author"
      type        = "string"
      description = "The key of the user who wrote the comment"
    }
  }
}

# RBAC: roles in the default tenant

resource "permitio_role" "reader" {
  key         = "reader"
  name        = "Reader"
  description = "Reads designs and comments, and comments"
  permissions = ["design:read", "comment:read", "comment:create"]
  depends_on  = [permitio_resource.design, permitio_resource.comment]
}

resource "permitio_role" "creator" {
  key         = "creator"
  name        = "Creator"
  description = "Also creates designs, and edits and deletes their own"
  permissions = ["design:read", "design:create", "comment:read", "comment:create"]
  depends_on  = [permitio_resource.design, permitio_resource.comment]
}

resource "permitio_role" "manager" {
  key         = "manager"
  name        = "Manager"
  description = "Does anything to any design or comment"
  permissions = [
    "design:create", "design:read", "design:edit", "design:delete",
    "comment:create", "comment:read", "comment:edit", "comment:delete",
  ]
  depends_on = [permitio_resource.design, permitio_resource.comment]
}

# ABAC: a creator edits and deletes their own designs; readers and creators their own comments

resource "permitio_user_set" "readers" {
  key        = "readers"
  name       = "Readers"
  conditions = jsonencode({ "allOf" : [{ "user.roles" : { "array_contains" : "reader" } }] })
  depends_on = [permitio_role.reader]
}

resource "permitio_user_set" "creators" {
  key        = "creators"
  name       = "Creators"
  conditions = jsonencode({ "allOf" : [{ "user.roles" : { "array_contains" : "creator" } }] })
  depends_on = [permitio_role.creator]
}

resource "permitio_resource_set" "own_design" {
  key        = "own_design"
  name       = "Own designs"
  resource   = permitio_resource.design.key
  conditions = jsonencode({ "allOf" : [{ "resource.creator" : { "equals" : { "ref" : "user.key" } } }] })
  depends_on = [permitio_resource.design]
}

resource "permitio_resource_set" "own_comment" {
  key        = "own_comment"
  name       = "Own comments"
  resource   = permitio_resource.comment.key
  conditions = jsonencode({ "allOf" : [{ "resource.author" : { "equals" : { "ref" : "user.key" } } }] })
  depends_on = [permitio_resource.comment]
}

resource "permitio_condition_set_rule" "creators_edit_own_designs" {
  user_set     = permitio_user_set.creators.key
  resource_set = permitio_resource_set.own_design.key
  permission   = "design:edit"
}

resource "permitio_condition_set_rule" "creators_delete_own_designs" {
  user_set     = permitio_user_set.creators.key
  resource_set = permitio_resource_set.own_design.key
  permission   = "design:delete"
}

resource "permitio_condition_set_rule" "readers_edit_own_comments" {
  user_set     = permitio_user_set.readers.key
  resource_set = permitio_resource_set.own_comment.key
  permission   = "comment:edit"
}

resource "permitio_condition_set_rule" "readers_delete_own_comments" {
  user_set     = permitio_user_set.readers.key
  resource_set = permitio_resource_set.own_comment.key
  permission   = "comment:delete"
}

resource "permitio_condition_set_rule" "creators_edit_own_comments" {
  user_set     = permitio_user_set.creators.key
  resource_set = permitio_resource_set.own_comment.key
  permission   = "comment:edit"
}

resource "permitio_condition_set_rule" "creators_delete_own_comments" {
  user_set     = permitio_user_set.creators.key
  resource_set = permitio_resource_set.own_comment.key
  permission   = "comment:delete"
}

# ReBAC: the owner of a design moderates the comments on it

resource "permitio_relation" "parent" {
  key              = "parent"
  name             = "Parent"
  subject_resource = permitio_resource.design.key
  object_resource  = permitio_resource.comment.key
  depends_on       = [permitio_resource.design, permitio_resource.comment]
}

# The app assigns it to a design's creator, on that design only.
resource "permitio_role" "design_owner" {
  key         = "owner"
  name        = "Owner"
  description = "Created this design"
  resource    = permitio_resource.design.key
  permissions = ["read"]
  depends_on  = [permitio_resource.design]
}

resource "permitio_role" "comment_moderator" {
  key         = "moderator"
  name        = "Moderator"
  description = "Deletes this comment"
  resource    = permitio_resource.comment.key
  permissions = ["delete"]
  depends_on  = [permitio_resource.comment]
}

# design:<id>#owner gets comment:<id>#moderator on every comment whose parent is that design.
resource "permitio_role_derivation" "owner_moderates_comments" {
  role        = permitio_role.design_owner.key
  on_resource = permitio_resource.design.key
  to_role     = permitio_role.comment_moderator.key
  resource    = permitio_resource.comment.key
  linked_by   = permitio_relation.parent.key
  depends_on = [
    permitio_role.design_owner,
    permitio_role.comment_moderator,
    permitio_relation.parent,
  ]
}
