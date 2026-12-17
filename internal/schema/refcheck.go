package schema

import (
	"context"
	"errors"
	"fmt"
	"slices"

	"github.com/klskk23/nexus-assets/internal/compute"
	"github.com/klskk23/nexus-assets/internal/i18n"
	"github.com/klskk23/nexus-assets/internal/model"
)

// ErrFieldReferenced blocks deleting a field something still reads.
var ErrFieldReferenced = errors.New("field is still referenced")

// ErrFieldInUse blocks deleting a field that assets carry values for.
var ErrFieldInUse = errors.New("field still holds data on existing assets")

// Referrer names a computed field or category display key reading a definition.
type Referrer struct {
	Kind  string `json:"kind"`
	ID    string `json:"id"`
	Label string `json:"label"`
}

// Message renders a reference at the request's language boundary.
func (r Referrer) Message() i18n.Message {
	if r.Kind == "display_key" {
		return i18n.M(i18n.KeyRefDisplayKey, r.Label)
	}
	return i18n.M(i18n.KeyRefComputedKey, r.Label)
}

// String keeps Referrer printable in logs and tests.
func (r Referrer) String() string { return r.Message().Error() }

// ReferrersOf uses field identity and simultaneous reach, not ancestor paths or
// a global key match. Two disjoint models can define independent identical keys.
func (s *Store) ReferrersOf(ctx context.Context, fieldID, key string) ([]Referrer, error) {
	snapshot, err := s.Snapshot(ctx)
	if err != nil {
		return nil, err
	}
	return snapshot.referrersOf(fieldID, key)
}

func (s *SchemaSnapshot) referrersOf(fieldID, key string) ([]Referrer, error) {
	target, err := s.FieldReach(fieldID)
	if err != nil {
		return nil, err
	}
	var out []Referrer
	for _, f := range s.fields {
		if f.Type != model.FieldComputed || f.ID == fieldID {
			continue
		}
		reach, err := s.FieldReach(f.ID)
		if err != nil {
			return nil, err
		}
		if !reachesOverlap(target, reach) {
			continue
		}
		refs, err := templateRefs(f.Key, f.Options.Template)
		if err != nil {
			return nil, fmt.Errorf("computed field %q has an unparsable template: %w", f.Key, err)
		}
		if slices.Contains(refs, key) {
			out = append(out, Referrer{Kind: "field", ID: f.ID, Label: f.Label})
		}
	}
	slices.SortFunc(out, func(a, b Referrer) int {
		if a.ID < b.ID {
			return -1
		}
		if a.ID > b.ID {
			return 1
		}
		return 0
	})
	return out, nil
}

func reachesOverlap(a, b FieldReach) bool {
	if len(a.CategoryIDs) > 0 && len(b.ModelIDs) > 0 || len(b.CategoryIDs) > 0 && len(a.ModelIDs) > 0 {
		return true
	}
	for _, id := range a.CategoryIDs {
		if slices.Contains(b.CategoryIDs, id) {
			return true
		}
	}
	for _, id := range a.ModelIDs {
		if slices.Contains(b.ModelIDs, id) {
			return true
		}
	}
	return false
}

func templateRefs(name, text string) ([]string, error) {
	p, err := compute.Parse(name, text)
	if err != nil {
		return nil, err
	}
	return p.AttrReferences(), nil
}

// Blocker names an asset standing in the way of deleting a field.
type Blocker struct {
	AssetID string `json:"asset_id"`
	Name    string `json:"name"`
}

const blockerLimit = 5
