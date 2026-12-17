package importer

import (
	"testing"

	"github.com/klskk23/nexus-assets/internal/holder"
	"github.com/klskk23/nexus-assets/internal/i18n"
	"github.com/klskk23/nexus-assets/internal/model"
)

// Decision 245: two holders may share a name -- a 机房 under each company is
// ordinary -- and a name that matches both is refused on its row instead of
// sending the devices to whichever one was read last.
func TestImportRefusesAHolderNameThatMatchesTwo(t *testing.T) {
	f := newFixture(t)
	for _, company := range []string{"A公司", "B公司"} {
		c, err := f.holders.Create(f.ctx, holder.CreateInput{Type: model.EntityCompany, Name: company})
		if err != nil {
			t.Fatal(err)
		}
		if _, err := f.holders.Create(f.ctx, holder.CreateInput{Type: model.EntityLocation, Name: "机房", ParentID: &c.ID}); err != nil {
			t.Fatal(err)
		}
	}
	rep, err := f.svc.Preview(f.ctx, i18n.ZH, f.catID, f.userID, csvOf(
		"SDWAN-X100,机房,,001A2B3C4D01,2.1.3",
		"SDWAN-X100,上海仓库,,001A2B3C4D02,2.1.3",
	))
	if err != nil {
		t.Fatal(err)
	}
	if rep.OK != 1 || rep.Rows[0].Status != "error" || rep.Rows[0].Fields[ColHolder] == "" {
		t.Fatalf("the ambiguous row should be refused on the holder column: %+v", rep)
	}
	if rep.Rows[1].Status != "ok" {
		t.Errorf("an unambiguous name still resolves: %+v", rep.Rows[1])
	}
}
