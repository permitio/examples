# The example's policy: the blog resource, three roles (RBAC), and a rule that lets editors delete
# the blogs they wrote (ABAC). The setup (`go run ./cmd/setup`, or the Compose `setup` service)
# applies it; you can also apply it yourself with `terraform apply`.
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

# The resource. The app sends each blog's author with the delete check.

resource "permitio_resource" "blog" {
  key         = "blog"
  name        = "Blog"
  description = "A blog post"
  actions = {
    "read"   = { name = "Read" }
    "write"  = { name = "Write" }
    "delete" = { name = "Delete" }
  }
  attributes = {
    "author" = {
      name        = "Author"
      type        = "string"
      description = "The key of the user who wrote the blog"
    }
  }
}

# RBAC: roles in the default tenant

resource "permitio_role" "owner" {
  key         = "owner"
  name        = "Owner"
  description = "Reads, writes and deletes any blog"
  permissions = ["blog:read", "blog:write", "blog:delete"]
  depends_on  = [permitio_resource.blog]
}

resource "permitio_role" "editor" {
  key         = "editor"
  name        = "Editor"
  description = "Reads and writes blogs, and deletes their own"
  permissions = ["blog:read", "blog:write"]
  depends_on  = [permitio_resource.blog]
}

resource "permitio_role" "viewer" {
  key         = "viewer"
  name        = "Viewer"
  description = "Reads blogs"
  permissions = ["blog:read"]
  depends_on  = [permitio_resource.blog]
}

# ABAC: an editor deletes the blogs whose author is them

resource "permitio_user_set" "editors" {
  key        = "editors"
  name       = "Editors"
  conditions = jsonencode({ "allOf" : [{ "user.roles" : { "array_contains" : "editor" } }] })
  depends_on = [permitio_role.editor]
}

resource "permitio_resource_set" "own_blogs" {
  key        = "own_blogs"
  name       = "Own blogs"
  resource   = permitio_resource.blog.key
  conditions = jsonencode({ "allOf" : [{ "resource.author" : { "equals" : { "ref" : "user.key" } } }] })
  depends_on = [permitio_resource.blog]
}

resource "permitio_condition_set_rule" "editors_delete_own_blogs" {
  user_set     = permitio_user_set.editors.key
  resource_set = permitio_resource_set.own_blogs.key
  permission   = "blog:delete"
}
