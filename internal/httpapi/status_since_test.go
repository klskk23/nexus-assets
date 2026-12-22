package httpapi

import (
	"net/http"
	"slices"
	"testing"
	"time"
)

type detailSince struct {
	Asset struct {
		Status    string    `json:"status"`
		CreatedAt time.Time `json:"created_at"`
	} `json:"asset"`
	StatusSince *time.Time `json:"status_since"`
}

func (h *harness) since(t *testing.T, id string) detailSince {
	t.Helper()
	rec := h.get(t, "/api/assets/"+id)
	if rec.Code != http.StatusOK {
		t.Fatalf("detail: %d %s", rec.Code, rec.Body.String())
	}
	return decode[detailSince](t, rec)
}

// How long a device has been in its status (033 decision 266) comes from the
// movement log: the creation until its status first changes, then the event
// that changed it -- and a move that leaves the status alone does not restart
// the clock, because "in repair for 16 days" is about the repair, not about
// which bench it is on.
func TestStatusSinceFollowsTheStatusNotEveryMove(t *testing.T) {
	h := newHarness(t)
	h.seed(t, 0, 1)
	id := h.firstAssetID(t)

	created := h.since(t, id)
	if created.StatusSince == nil || created.StatusSince.Sub(created.Asset.CreatedAt).Abs() > time.Second {
		t.Fatalf("a new device has been in its status since it was recorded: %+v", created)
	}

	rec := h.post(t, "/api/transfers", `{"asset_ids":["`+id+`"],"to_status":"in_repair"}`)
	if rec.Code != http.StatusCreated {
		t.Fatalf("to repair: %d %s", rec.Code, rec.Body.String())
	}
	repaired := h.since(t, id)
	if repaired.Asset.Status != "in_repair" || repaired.StatusSince == nil ||
		!repaired.StatusSince.After(*created.StatusSince) {
		t.Fatalf("sending it to repair restarts the clock: %+v then %+v", created, repaired)
	}

	// Moved to another holder, still in repair.
	rec = h.post(t, "/api/transfers", `{"asset_ids":["`+id+`"],"to_holder_type":"user","to_holder_id":"`+h.userID+`"}`)
	if rec.Code != http.StatusCreated {
		t.Fatalf("move: %d %s", rec.Code, rec.Body.String())
	}
	moved := h.since(t, id)
	if moved.Asset.Status != "in_repair" || moved.StatusSince == nil || !moved.StatusSince.Equal(*repaired.StatusSince) {
		t.Errorf("a move within the status keeps the date: %v, then %v", repaired.StatusSince, moved.StatusSince)
	}
}

// The moves the page offers are the server's rule, read for this device: a
// lost device can come back to stock or be written off, not be handed out;
// a written-off one goes nowhere.
func TestDetailListsWhereTheDeviceMayGo(t *testing.T) {
	h := newHarness(t)
	h.seed(t, 0, 1)
	id := h.firstAssetID(t)
	next := func() []string {
		return decode[struct {
			Next []string `json:"next_statuses"`
		}](t, h.get(t, "/api/assets/"+id)).Next
	}
	if got := next(); !slices.Equal(got, []string{"in_use", "in_repair", "lost", "retired"}) {
		t.Errorf("from stock: %v", got)
	}
	if rec := h.post(t, "/api/transfers", `{"asset_ids":["`+id+`"],"to_status":"lost"}`); rec.Code != http.StatusCreated {
		t.Fatalf("lose it: %d %s", rec.Code, rec.Body.String())
	}
	if got := next(); !slices.Equal(got, []string{"in_stock", "retired"}) {
		t.Errorf("from lost: %v", got)
	}
	if rec := h.post(t, "/api/transfers", `{"asset_ids":["`+id+`"],"to_status":"retired"}`); rec.Code != http.StatusCreated {
		t.Fatalf("retire it: %d %s", rec.Code, rec.Body.String())
	}
	if got := next(); len(got) != 0 {
		t.Errorf("from retired, a terminal status: %v", got)
	}
}
