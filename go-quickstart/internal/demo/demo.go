// Package demo holds the demo users and blogs that the setup creates in Permit and the app starts
// with, so both agree on who wrote what.
package demo

import "slices"

// Tenant is the Permit tenant the roles are assigned in and the checks are made in.
const Tenant = "default"

// Roles are the role keys that terraform/main.tf creates, from the most to the least access.
var Roles = []string{"owner", "editor", "viewer"}

// User is a demo user and the role it gets in Tenant.
type User struct {
	Key  string
	Role string
}

// Users are the demo users the setup creates in Permit, one per role.
var Users = []User{
	{Key: "owner@example.com", Role: "owner"},
	{Key: "editor@example.com", Role: "editor"},
	{Key: "viewer@example.com", Role: "viewer"},
}

// Blog is a blog the app starts with.
type Blog struct {
	Title  string
	Author string
}

// Blogs are the blogs the app starts with: one by the owner and one by the editor, so the editor
// has a blog it may delete (its own) and one it may not.
var Blogs = []Blog{
	{Title: "Welcome to the blog", Author: "owner@example.com"},
	{Title: "Release notes", Author: "editor@example.com"},
}

// IsRole tells whether role is one of Roles.
func IsRole(role string) bool {
	return slices.Contains(Roles, role)
}
