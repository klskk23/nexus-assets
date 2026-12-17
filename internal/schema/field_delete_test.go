package schema

import (
	"context"
	"database/sql"
	"errors"
	"testing"

	"github.com/klskk23/nexus-assets/internal/model"
)

func attrOf(t *testing.T, s *Store, ctx context.Context, assetID, key string) (any, int) {
	t.Helper()
	var value sql.NullString
	var version int
	if err := s.db.ReadDB().QueryRowContext(ctx,
		`SELECT json_extract(attrs, '$.' || ?), version FROM assets WHERE id = ?`, key, assetID).
		Scan(&value, &version); err != nil {
		t.Fatal(err)
	}
	if !value.Valid {
		return nil, version
	}
	return value.String, version
}

// Decision 241: an unbound field whose archived values can only be its own is
// deleted together with them, after the preview of exactly those values is
// confirmed.
func TestDeleteFieldPurgesItsOwnArchivedValuesOnceConfirmed(t *testing.T) {
	s, ctx := newStore(t)
	root, _ := tree(t, s, ctx)
	f, err := s.CreateField(ctx, CreateFieldInput{Key: "retired", Label: "Retired", Type: model.FieldText})
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"a1", "a2", "a3", "a4", "a5", "a6"} {
		seedAsset(t, s, ctx, root.ID, id, `{"retired":"v-`+id+`"}`)
	}
	seedAsset(t, s, ctx, root.ID, "untouched", `{"other":"x"}`)
	if err := s.db.Write(ctx, func(ctx context.Context, tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, `INSERT INTO asset_unique_values (asset_id, field_key, value, scope_id, created_at, archived_at)
			VALUES ('a1', 'retired', 'v-a1', ?, '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z')`, root.ID)
		return err
	}); err != nil {
		t.Fatal(err)
	}

	preview, _, err := s.PreviewFieldDelete(ctx, f.ID)
	if err != nil {
		t.Fatal(err)
	}
	if preview.Archived != 6 || len(preview.Samples) != sampleLimit || !preview.RequiresConfirmation || preview.ConfirmationToken == "" {
		t.Fatalf("preview: %+v", preview)
	}

	res, err := s.DeleteFieldConfirmed(ctx, f.ID, preview.ConfirmationToken)
	if err != nil {
		t.Fatalf("confirmed delete: %v", err)
	}
	if len(res.Purged) != 6 || res.Purged[0].Value != "v-a1" {
		t.Errorf("every removed value should be reported for the audit entry: %+v", res.Purged)
	}
	if v, version := attrOf(t, s, ctx, "a1", "retired"); v != nil || version != 2 {
		t.Errorf("a1: value %v version %d, want gone and version 2", v, version)
	}
	if _, version := attrOf(t, s, ctx, "untouched", "other"); version != 1 {
		t.Errorf("a device without the value is not touched, version %d", version)
	}
	var claims int
	if err := s.db.ReadDB().QueryRowContext(ctx,
		`SELECT count(*) FROM asset_unique_values WHERE field_key = 'retired'`).Scan(&claims); err != nil {
		t.Fatal(err)
	}
	if claims != 0 {
		t.Errorf("%d unique rows of the deleted field remain", claims)
	}
	if _, err := s.GetField(ctx, f.ID); !errors.Is(err, ErrNotFound) {
		t.Errorf("the definition should be gone: %v", err)
	}
}

// The token covers the values it was shown for: a device edited after the
// preview makes it stale, and nothing is removed.
func TestDeleteFieldTokenGoesStaleWhenADeviceChanges(t *testing.T) {
	s, ctx := newStore(t)
	root, _ := tree(t, s, ctx)
	f, err := s.CreateField(ctx, CreateFieldInput{Key: "retired", Label: "Retired", Type: model.FieldText})
	if err != nil {
		t.Fatal(err)
	}
	seedAsset(t, s, ctx, root.ID, "a1", `{"retired":"old"}`)
	preview, _, err := s.PreviewFieldDelete(ctx, f.ID)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.db.Write(ctx, func(ctx context.Context, tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, `UPDATE assets SET attrs = '{"retired":"new"}', version = version + 1 WHERE id = 'a1'`)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.DeleteFieldConfirmed(ctx, f.ID, preview.ConfirmationToken); !errors.Is(err, ErrImpactStale) {
		t.Fatalf("want ErrImpactStale, got %v", err)
	}
	if _, err := s.DeleteFieldConfirmed(ctx, f.ID, "not-hex"); !errors.Is(err, ErrImpactStale) {
		t.Fatalf("a malformed token is stale, got %v", err)
	}
	if v, _ := attrOf(t, s, ctx, "a1", "retired"); v != "new" {
		t.Errorf("a refused delete must remove nothing, got %v", v)
	}
}

// Another definition of the same key bound where the device sits -- here on
// its parent, not selected down to it -- is one selection away from reading
// the archived value as its own. Whose value it is cannot be told, so it
// stays and the delete is refused. Guessing would delete the other field's
// data, or hand it a value it never wrote.
func TestDeleteFieldRefusesArchivedValuesALatentFieldCouldClaim(t *testing.T) {
	s, ctx := newStore(t)
	root, child := tree(t, s, ctx)
	mine, err := s.CreateField(ctx, CreateFieldInput{Key: "loc", Label: "Mine", Type: model.FieldText})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreateField(ctx, CreateFieldInput{Key: "loc", Label: "Parents", Type: model.FieldText,
		CategoryIDs: []string{root.ID}}); err != nil {
		t.Fatal(err)
	}
	seedAsset(t, s, ctx, child.ID, "orphan", `{"loc":"A-01"}`)

	_, res, err := s.PreviewFieldDelete(ctx, mine.ID)
	if !errors.Is(err, ErrFieldArchivedAmbiguous) || res.Total != 1 || res.Blockers[0].AssetID != "orphan" {
		t.Fatalf("want the orphan reported as ambiguous, got %+v %v", res, err)
	}
	if _, err := s.DeleteFieldConfirmed(ctx, mine.ID, ""); !errors.Is(err, ErrFieldArchivedAmbiguous) {
		t.Fatalf("delete: want ErrFieldArchivedAmbiguous, got %v", err)
	}
	if v, _ := attrOf(t, s, ctx, "orphan", "loc"); v != "A-01" {
		t.Errorf("the value must stay, got %v", v)
	}
}

// A same-key field on a sibling category can never reach the device, so it
// does not make the value ambiguous -- reusing a key like "rack" across
// categories is ordinary, and refusing here would leave most retired fields
// undeletable after all. The sibling's own values are untouched.
func TestDeleteFieldPurgesDespiteASameKeyFieldElsewhere(t *testing.T) {
	s, ctx := newStore(t)
	root, _ := tree(t, s, ctx)
	other, err := s.CreateCategory(ctx, CreateCategoryInput{Code: "SW", Name: "交换机"})
	if err != nil {
		t.Fatal(err)
	}
	mine, err := s.CreateField(ctx, CreateFieldInput{Key: "loc", Label: "Mine", Type: model.FieldText})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreateField(ctx, CreateFieldInput{Key: "loc", Label: "Theirs", Type: model.FieldText,
		CategoryIDs: []string{other.ID}}); err != nil {
		t.Fatal(err)
	}
	seedAsset(t, s, ctx, root.ID, "orphan", `{"loc":"A-01"}`)
	seedAsset(t, s, ctx, other.ID, "theirs", `{"loc":"B-02"}`)

	preview, _, err := s.PreviewFieldDelete(ctx, mine.ID)
	if err != nil || preview.Archived != 1 {
		t.Fatalf("preview: %+v %v", preview, err)
	}
	if _, err := s.DeleteFieldConfirmed(ctx, mine.ID, preview.ConfirmationToken); err != nil {
		t.Fatal(err)
	}
	if v, _ := attrOf(t, s, ctx, "orphan", "loc"); v != nil {
		t.Errorf("the orphan's archived value should be gone, got %v", v)
	}
	if v, _ := attrOf(t, s, ctx, "theirs", "loc"); v != "B-02" {
		t.Errorf("the sibling field's value must stay, got %v", v)
	}
}

// A token is authority for a purge, never for anything else: presenting one
// when there is nothing to purge changes nothing about the answer.
func TestDeleteFieldWithNothingToPurgeNeedsNoToken(t *testing.T) {
	s, ctx := newStore(t)
	f, err := s.CreateField(ctx, CreateFieldInput{Key: "typo", Label: "Typo", Type: model.FieldText})
	if err != nil {
		t.Fatal(err)
	}
	preview, _, err := s.PreviewFieldDelete(ctx, f.ID)
	if err != nil || preview.RequiresConfirmation || preview.ConfirmationToken != "" {
		t.Fatalf("preview of a clean delete: %+v %v", preview, err)
	}
	if _, err := s.DeleteFieldConfirmed(ctx, f.ID, ""); err != nil {
		t.Fatal(err)
	}
}
