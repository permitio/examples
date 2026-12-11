// Package blog keeps the app's blogs in memory. A real app would keep them in its database.
package blog

import (
	"slices"
	"strconv"
	"sync"
)

// Blog is a blog post. Author is the key of the user who wrote it; the app sends it to Permit as
// the blog's `author` attribute, which the attribute-based rule compares with the user's key.
type Blog struct {
	ID     string `json:"id"`
	Title  string `json:"title"`
	Author string `json:"author"`
}

// Store holds the blogs in the order they were created. It is safe for concurrent use.
type Store struct {
	mu     sync.Mutex
	blogs  []Blog
	lastID int
}

// NewStore returns an empty store.
func NewStore() *Store {
	return &Store{}
}

// List returns every blog, oldest first.
func (s *Store) List() []Blog {
	s.mu.Lock()
	defer s.mu.Unlock()
	return slices.Clone(s.blogs)
}

// Create adds a blog with the next ID and returns it.
func (s *Store) Create(title, author string) Blog {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.lastID++
	created := Blog{ID: strconv.Itoa(s.lastID), Title: title, Author: author}
	s.blogs = append(s.blogs, created)
	return created
}

// Get returns the blog with the given ID, and false when there is none.
func (s *Store) Get(id string) (Blog, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	index := slices.IndexFunc(s.blogs, func(b Blog) bool { return b.ID == id })
	if index < 0 {
		return Blog{}, false
	}
	return s.blogs[index], true
}

// Delete removes the blog with the given ID, and returns false when there was none.
func (s *Store) Delete(id string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	before := len(s.blogs)
	s.blogs = slices.DeleteFunc(s.blogs, func(b Blog) bool { return b.ID == id })
	return len(s.blogs) < before
}
