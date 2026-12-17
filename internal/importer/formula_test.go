package importer

import (
	"strings"
	"testing"

	"github.com/klskk23/nexus-assets/internal/asset"
	"github.com/klskk23/nexus-assets/internal/i18n"
)

// Decision 240: a cell that a spreadsheet would run as a formula is written
// with a leading apostrophe, so opening an export runs nothing. Anybody who
// can edit a note could plant =HYPERLINK(...) or a DDE payload for whoever
// opened the next export.
//
// A plain number is left alone (-20 is not a formula), and an import strips
// exactly the apostrophe an export adds, so a value comes back as it went out.
func TestCellsASpreadsheetWouldRunAreDefused(t *testing.T) {
	f := newFixture(t)
	if _, err := f.svc.Commit(f.ctx, i18n.ZH, f.catID, f.userID, csvOf(
		`SDWAN-X100,上海仓库,=1+2,001A2B3C4D01,@SUM(A1)`,
		`SDWAN-X100,上海仓库,'=HYPERLINK(x),001A2B3C4D02,-20`,
	)); err != nil {
		t.Fatal(err)
	}
	res, err := f.assets.List(f.ctx, asset.ListFilter{CategoryID: f.catID, Limit: 10})
	if err != nil {
		t.Fatal(err)
	}
	notes := map[string]bool{}
	for _, a := range res.Items {
		notes[a.Note] = true
	}
	if !notes["=1+2"] || !notes["=HYPERLINK(x)"] {
		t.Errorf("an imported apostrophe before a formula character is the export's and is dropped: %v", notes)
	}

	body, err := f.svc.Export(f.ctx, i18n.ZH, asset.ListFilter{CategoryID: f.catID}, nil)
	if err != nil {
		t.Fatal(err)
	}
	out := string(body)
	for _, want := range []string{`'=1+2`, `'@SUM(A1)`, `'=HYPERLINK(x)`, `,-20`} {
		if !strings.Contains(out, want) {
			t.Errorf("export should contain %q:\n%s", want, out)
		}
	}
	for _, bad := range []string{`,=1+2`, `,@SUM`, `,'-20`} {
		if strings.Contains(out, bad) {
			t.Errorf("export should not contain %q:\n%s", bad, out)
		}
	}
}
