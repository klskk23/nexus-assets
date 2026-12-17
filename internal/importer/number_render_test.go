package importer

import (
	"strings"
	"testing"

	"github.com/klskk23/nexus-assets/internal/asset"
	"github.com/klskk23/nexus-assets/internal/i18n"
	"github.com/klskk23/nexus-assets/internal/model"
	"github.com/klskk23/nexus-assets/internal/schema"
)

// Numbers come out as the number that was entered, in /rows (and so on every
// printed label) and in the CSV export.
//
// /rows trimmed trailing zeros off a string FormatFloat had already written
// without any, so 100 printed as "1" and 20 as "2"; the export wrote %v, so a
// purchase order of 4500012340 came out as 4.50001234e+09 (decision 243).
func TestNumbersRenderAsEntered(t *testing.T) {
	f := newFixture(t)
	qty, err := f.schema.CreateField(f.ctx, schema.CreateFieldInput{Key: "ports", Label: "端口数", Type: model.FieldNumber})
	if err != nil {
		t.Fatal(err)
	}
	po, err := f.schema.CreateField(f.ctx, schema.CreateFieldInput{Key: "po", Label: "采购单", Type: model.FieldNumber})
	if err != nil {
		t.Fatal(err)
	}
	for i, id := range []string{qty.ID, po.ID} {
		if err := f.schema.Bind(f.ctx, f.catID, id, 50+i); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := f.assets.Save(f.ctx, asset.SaveInput{
		CategoryID: f.catID, Status: model.StatusInStock, OwnerID: f.userID,
		Holder:  model.Holder{Type: model.HolderTypeEntity, ID: f.locID},
		Attrs:   map[string]any{"mac": "00:11:22:33:44:55", "ports": "100", "po": "4500012340"},
		ActorID: f.userID,
	}); err != nil {
		t.Fatal(err)
	}

	page, err := f.svc.Rows(f.ctx, i18n.ZH, asset.ListFilter{CategoryID: f.catID, Limit: 10})
	if err != nil {
		t.Fatal(err)
	}
	if got := page.Rows[0]["ports"]; got != "100" {
		t.Errorf("rows: ports = %q, want 100", got)
	}
	if got := page.Rows[0]["po"]; got != "4500012340" {
		t.Errorf("rows: po = %q, want 4500012340", got)
	}

	body, err := f.svc.Export(f.ctx, i18n.ZH, asset.ListFilter{CategoryID: f.catID}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(body), ",100,4500012340") {
		t.Errorf("export should carry both numbers as entered:\n%s", body)
	}
}
