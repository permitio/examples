# The blog's policy: the blog and comment resources, the roles, the "own blog" and "own comment"
# resource sets (ABAC), and the blog-to-comment relation that makes a blog's author a moderator of
# its comments (ReBAC). The Compose `setup` service applies it; see README.md.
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
  description = "An environment-level Permit API key"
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

resource "permitio_resource" "blog" {
  key  = "blog"
  name = "Blogs"
  actions = {
    "create" = { "name" = "create" }
    "read"   = { "name" = "read" }
    "update" = { "name" = "update" }
    "delete" = { "name" = "delete" }
  }
  attributes = {
    "author" = {
      "description" = "The key of the user who created the blog"
      "type"        = "string"
    }
  }
}

resource "permitio_resource_set" "own_blog" {
  key      = "own_blog"
  name     = "Own Blogs"
  resource = permitio_resource.blog.key
  conditions = jsonencode({
    "allOf" : [
      {
        "allOf" : [
          { "resource.author" : { "equals" : { "ref" : "user.key" } } },
        ],
      },
    ],
  })
}

resource "permitio_resource" "comment" {
  key  = "comment"
  name = "Comments"
  actions = {
    "create" = { "name" = "create" }
    "update" = { "name" = "update" }
    "delete" = { "name" = "delete" }
  }
  attributes = {
    "author" = {
      "description" = "The key of the user who wrote the comment"
      "type"        = "string"
    }
  }
}

resource "permitio_resource_set" "own_comment" {
  key      = "own_comment"
  name     = "Own Comments"
  resource = permitio_resource.comment.key
  conditions = jsonencode({
    "allOf" : [
      {
        "allOf" : [
          { "resource.author" : { "equals" : { "ref" : "user.key" } } },
        ],
      },
    ],
  })
}

# A comment's parent is its blog: the app writes the tuple blog:<id> parent comment:<id>.
resource "permitio_relation" "blog_comment_relation" {
  key              = "parent"
  name             = "Blog parent of Comment"
  subject_resource = permitio_resource.blog.key
  object_resource  = permitio_resource.comment.key
}

# The app gives a blog's creator this role on that blog instance.
resource "permitio_role" "blog_author" {
  key         = "author"
  name        = "author"
  description = "Update and delete own blogs"
  resource    = permitio_resource.blog.key
  permissions = ["update", "delete"]
}

resource "permitio_role" "comment_moderator" {
  key         = "moderator"
  name        = "moderator"
  description = "Delete comments on own blogs"
  resource    = permitio_resource.comment.key
  permissions = ["delete"]
}

# The author of a blog is a moderator of its child comments.
resource "permitio_role_derivation" "blog_author_comment_moderator" {
  role        = permitio_role.blog_author.key
  on_resource = permitio_resource.blog.key
  resource    = permitio_resource.comment.key
  to_role     = permitio_role.comment_moderator.key
  linked_by   = permitio_relation.blog_comment_relation.key
}

resource "permitio_role" "viewer" {
  key         = "viewer"
  name        = "viewer"
  description = "Read blogs and comment on them"
  permissions = ["blog:read", "comment:create"]
  depends_on  = [permitio_resource.blog, permitio_resource.comment]
}

resource "permitio_role" "editor" {
  key         = "editor"
  name        = "editor"
  description = "Read and create blogs, and update and delete own blogs"
  permissions = ["blog:read", "blog:create"]
  depends_on  = [permitio_resource.blog]
}

resource "permitio_role" "admin" {
  key         = "admin"
  name        = "admin"
  description = "Delete any blog or comment"
  permissions = ["blog:delete", "comment:delete"]
  depends_on  = [permitio_resource.blog, permitio_resource.comment]
}

# A role's users form a user set too, keyed `__autogen_<role key>`. Permit stores a rule given the
# role's key under that key, and the provider reads a rule back by the key written here, so these
# rules name the user set itself; with the role's key, every apply would create them again.
resource "permitio_condition_set_rule" "allow_editors_to_update_own_blogs" {
  user_set     = "__autogen_${permitio_role.editor.key}"
  resource_set = permitio_resource_set.own_blog.key
  permission   = "blog:update"
}

resource "permitio_condition_set_rule" "allow_editors_to_delete_own_blogs" {
  user_set     = "__autogen_${permitio_role.editor.key}"
  resource_set = permitio_resource_set.own_blog.key
  permission   = "blog:delete"
}

resource "permitio_condition_set_rule" "allow_viewers_to_update_own_comments" {
  user_set     = "__autogen_${permitio_role.viewer.key}"
  resource_set = permitio_resource_set.own_comment.key
  permission   = "comment:update"
}

resource "permitio_condition_set_rule" "allow_viewers_to_delete_own_comments" {
  user_set     = "__autogen_${permitio_role.viewer.key}"
  resource_set = permitio_resource_set.own_comment.key
  permission   = "comment:delete"
}
