package importer

import (
	"fmt"
	"strings"
	"testing"

	"github.com/klskk23/nexus-assets/internal/asset"
	"github.com/klskk23/nexus-assets/internal/i18n"
)

// Decision 244: an export carries every matching device. Both kinds used to
// borrow the list page's query, whose page is capped at 200, so a category of
// 250 exported 200 rows and said nothing.
func TestExportCarriesEveryDeviceNotOnePage(t *testing.T) {
	f := newFixture(t)
	var rows []string
	for i := 0; i < 250; i++ {
		rows = append(rows, fmt.Sprintf("SDWAN-X100,上海仓库,,02%010X,2.1.3", i))
	}
	if _, err := f.svc.Commit(f.ctx, i18n.ZH, f.catID, f.userID, csvOf(rows...)); err != nil {
		t.Fatal(err)
	}

	body, err := f.svc.Export(f.ctx, i18n.ZH, asset.ListFilter{CategoryID: f.catID}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if n := dataLines(string(body)); n != 250 {
		t.Errorf("filter export: %d data rows, want 250", n)
	}

	var ids []string
	for offset := 0; offset < 250; offset += 200 {
		page, err := f.assets.List(f.ctx, asset.ListFilter{CategoryID: f.catID, Limit: 200, Offset: offset})
		if err != nil {
			t.Fatal(err)
		}
		for _, a := range page.Items {
			ids = append(ids, a.ID)
		}
	}
	files, err := f.svc.ExportSelected(f.ctx, i18n.ZH, ids)
	if err != nil {
		t.Fatal(err)
	}
	if len(files) != 1 {
		t.Fatalf("one category, one file; got %d", len(files))
	}
	if n := dataLines(string(files[0].Body)); n != 250 {
		t.Errorf("selected export: %d data rows, want 250", n)
	}
}

// dataLines counts the rows under the header line.
func dataLines(csv string) int {
	return len(strings.Split(strings.TrimSpace(csv), "\n")) - 1
}
