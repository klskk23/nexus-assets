package httpapi

import (
	"net/http"
	"strings"
	"testing"

	"github.com/klskk23/nexus-assets/internal/asset"
)

// Decision 244: more than 200 labels in one request is refused, and says so.
// It used to be quietly cut to the first 200 (the list page's cap) -- the
// dry-run count said 200 as well, so nothing on screen showed that a hundred
// ticked devices would get no label.
func TestPrintRefusesMoreThanItCanSendInsteadOfDroppingTheRest(t *testing.T) {
	fake := newFakePrintService(t)
	h := newHarnessWithPrinting(t, fake.server.URL)
	h.seed(t, 0, 201)
	if rec := h.patch(t, "/api/categories/"+h.catID, `{"print_preset_ids":["preset-rt"]}`); rec.Code != http.StatusOK {
		t.Fatal(rec.Body.String())
	}
	var ids []string
	for offset := 0; offset < 201; offset += 200 {
		page, err := h.assets.List(h.ctx, asset.ListFilter{Limit: 200, Offset: offset})
		if err != nil {
			t.Fatal(err)
		}
		for _, a := range page.Items {
			ids = append(ids, a.ID)
		}
	}
	if len(ids) != 201 {
		t.Fatalf("seeded %d", len(ids))
	}
	body := `{"ids":["` + strings.Join(ids, `","`) + `"],"dry_run":true}`
	rec := h.post(t, "/api/print", body)
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("want 422, got %d %s", rec.Code, rec.Body.String())
	}
	if msg := decode[Envelope](t, rec).Error.Message; !strings.Contains(msg, "201") || !strings.Contains(msg, "200") {
		t.Errorf("the refusal should give both numbers, got %q", msg)
	}
	if len(fake.requests) != 0 {
		t.Errorf("nothing should have been sent, %d requests", len(fake.requests))
	}
}
