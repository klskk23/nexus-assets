package importer

import (
	"strings"
	"testing"

	"github.com/klskk23/nexus-assets/internal/i18n"
)

// A refused model reads in the request's language. Message.Error() renders
// the default language, so an English preview said 找不到型号「NOPE」.
func TestPreviewExplainsAnUnknownModelInTheRequestLanguage(t *testing.T) {
	f := newFixture(t)
	rep, err := f.svc.Preview(f.ctx, i18n.EN, f.catID, f.userID, csvOf("NOPE,上海仓库,,001A2B3C4D02,2.1.3"))
	if err != nil {
		t.Fatal(err)
	}
	if got := rep.Rows[0].Fields[ColModel]; !strings.Contains(got, `"NOPE"`) || strings.Contains(got, "找不到") {
		t.Errorf("want the English sentence, got %q", got)
	}
}
