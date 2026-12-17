package asset

import (
	"testing"

	"github.com/klskk23/nexus-assets/internal/model"
	"github.com/klskk23/nexus-assets/internal/schema"
)

// Decision 243: a number is indexed the way json_extract reads it back --
// decimal, never exponent form. fmt's %v writes a float64 of 4500012345 as
// "4.500012345e+09", so searching for the purchase order a person typed found
// nothing, and reindexing (which reads with json_extract) wrote "4500012345"
// beside it: one value, two spellings.
func TestNumbersAreIndexedInDecimal(t *testing.T) {
	f := newFixture(t)
	po, err := f.schema.CreateField(f.ctx, schema.CreateFieldInput{Key: "po", Label: "PO", Type: model.FieldNumber, Searchable: true})
	if err != nil {
		t.Fatal(err)
	}
	asset, err := f.schema.CreateField(f.ctx, schema.CreateFieldInput{Key: "asset_no", Label: "资产号", Type: model.FieldNumber, IsUnique: true})
	if err != nil {
		t.Fatal(err)
	}
	for i, id := range []string{po.ID, asset.ID} {
		if err := f.schema.Bind(f.ctx, f.catID, id, 40+i); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := f.save(t, SaveInput{Attrs: map[string]any{"mac": "00:11:22:33:44:55", "po": "4500012345", "asset_no": "20261217001"}}); err != nil {
		t.Fatal(err)
	}

	for _, q := range []string{"4500012345", "20261217001"} {
		res, err := f.svc.List(f.ctx, ListFilter{Q: q})
		if err != nil {
			t.Fatal(err)
		}
		if res.Total != 1 {
			t.Errorf("searching for %s found %d", q, res.Total)
		}
	}

	stored := map[string]string{}
	for _, table := range []string{"asset_search_values", "asset_unique_values"} {
		rows, err := f.svc.db.ReadDB().QueryContext(f.ctx, `SELECT field_key, value FROM `+table)
		if err != nil {
			t.Fatal(err)
		}
		for rows.Next() {
			var k, v string
			if err := rows.Scan(&k, &v); err != nil {
				t.Fatal(err)
			}
			stored[table+"."+k] = v
		}
		if err := rows.Close(); err != nil {
			t.Fatal(err)
		}
	}
	for key, want := range map[string]string{
		"asset_search_values.po":       "4500012345",
		"asset_unique_values.asset_no": "20261217001",
	} {
		if stored[key] != want {
			t.Errorf("%s = %q, want %q", key, stored[key], want)
		}
	}

	// Rebuilding the index reads the same value back the same way.
	off, on := false, true
	for _, v := range []*bool{&off, &on} {
		if _, err := f.schema.UpdateField(f.ctx, po.ID, schema.UpdateFieldInput{Searchable: v}); err != nil {
			t.Fatal(err)
		}
	}
	var rebuilt string
	if err := f.svc.db.ReadDB().QueryRowContext(f.ctx,
		`SELECT value FROM asset_search_values WHERE field_key = 'po'`).Scan(&rebuilt); err != nil {
		t.Fatal(err)
	}
	if rebuilt != stored["asset_search_values.po"] {
		t.Errorf("a reindex spells the value %q, a save spelled it %q", rebuilt, stored["asset_search_values.po"])
	}
}
