package asset

import (
	"errors"
	"fmt"
	"testing"

	"github.com/klskk23/nexus-assets/internal/i18n"
)

// ListAll pages past the list's 200 cap, and past its own maximum refuses
// with both numbers instead of truncating (decision 244).
func TestListAllReadsEveryPageAndRefusesPastItsMaximum(t *testing.T) {
	f := newFixture(t)
	for i := 0; i < 205; i++ {
		if _, err := f.save(t, SaveInput{Attrs: map[string]any{"mac": fmt.Sprintf("00:11:22:33:%02X:%02X", i/256, i%256)}}); err != nil {
			t.Fatal(err)
		}
	}
	all, err := f.svc.ListAll(f.ctx, ListFilter{}, 1000)
	if err != nil {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	for _, a := range all {
		seen[a.ID] = true
	}
	if len(all) != 205 || len(seen) != 205 {
		t.Fatalf("got %d devices (%d distinct), want 205", len(all), len(seen))
	}

	_, err = f.svc.ListAll(f.ctx, ListFilter{}, 204)
	if !errors.Is(err, ErrTooMany) {
		t.Fatalf("want ErrTooMany, got %v", err)
	}
	if msg := i18n.Text(err, i18n.EN); msg != "This is 205 devices; at most 204 can be handled at once. Narrow it down and do it in parts." {
		t.Errorf("message: %q", msg)
	}
}
