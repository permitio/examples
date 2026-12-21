package blog_test

import (
	"sync"
	"testing"

	"goquickstart/internal/blog"
)

func TestCreateListGetDelete(t *testing.T) {
	store := blog.NewStore()
	first := store.Create("First", "a@example.com")
	second := store.Create("Second", "b@example.com")
	if first.ID != "1" || second.ID != "2" {
		t.Fatalf("IDs = %q, %q, want 1, 2", first.ID, second.ID)
	}

	got, ok := store.Get("2")
	if !ok || got != second {
		t.Errorf("Get(2) = %+v, %v, want %+v", got, ok, second)
	}
	if !store.Delete("1") {
		t.Error("Delete(1) = false, want true")
	}
	if store.Delete("1") {
		t.Error("deleting blog 1 twice succeeded")
	}
	if _, ok := store.Get("1"); ok {
		t.Error("blog 1 is still there")
	}
	if third := store.Create("Third", "a@example.com"); third.ID != "3" {
		t.Errorf("ID after a delete = %q, want 3: IDs are not reused", third.ID)
	}
	if list := store.List(); len(list) != 2 || list[0] != second {
		t.Errorf("List() = %+v, want Second then Third", list)
	}
}

func TestListReturnsACopy(t *testing.T) {
	store := blog.NewStore()
	store.Create("Original", "a@example.com")
	store.List()[0].Title = "Changed"
	if got, _ := store.Get("1"); got.Title != "Original" {
		t.Errorf("changing List()'s result changed the store: %q", got.Title)
	}
}

func TestConcurrentCreatesGetUniqueIDs(t *testing.T) {
	store := blog.NewStore()
	var wg sync.WaitGroup
	for range 50 {
		wg.Go(func() { store.Create("t", "a@example.com") })
	}
	wg.Wait()
	seen := map[string]bool{}
	for _, b := range store.List() {
		if seen[b.ID] {
			t.Fatalf("ID %s used twice", b.ID)
		}
		seen[b.ID] = true
	}
	if len(seen) != 50 {
		t.Errorf("%d blogs, want 50", len(seen))
	}
}
