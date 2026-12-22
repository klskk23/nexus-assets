package httpapi

import (
	"fmt"
	"net/http"
	"testing"

	"github.com/klskk23/nexus-assets/internal/asset"
	"github.com/klskk23/nexus-assets/internal/model"
)

type statusCountsBody struct {
	StatusCounts []asset.StatusCount `json:"status_counts"`
	Total        int                 `json:"total"`
}

/*
The number on each status tab and the list that tab opens, compared against
each other (033 decision 257).

Compared to each other rather than to constants, for the reason
TestHolderCountsAgreeWithTheFilteredList gives: the two are two requests, and
a fixture change would move both constants at once.

Read with a second filter on, because that is the whole point of the tabs --
"in stock, at this holder" -- and with the status filter itself on, because the
tabs must not collapse to the one that is selected.
*/
func TestStatusCountsAgreeWithTheFilteredList(t *testing.T) {
	h := newHarness(t)
	_, _, lab, _ := seedHolderTree(t, h)

	h.putAt(t, lab, "001A2B3C4D01", model.StatusInStock)
	h.putAt(t, lab, "001A2B3C4D02", model.StatusInStock)
	h.putAt(t, lab, "001A2B3C4D03", model.StatusRetired)
	h.putAt(t, h.locID, "001A2B3C4D04", model.StatusInStock)

	filter := fmt.Sprintf("holder_type=entity&holder_id=%s", lab)
	rec := h.get(t, "/api/assets/status-counts?"+filter+"&status=retired")
	if rec.Code != http.StatusOK {
		t.Fatalf("status counts returned %d: %s", rec.Code, rec.Body.String())
	}
	body := decode[statusCountsBody](t, rec)

	statuses := decode[[]model.Status](t, h.get(t, "/api/statuses"))
	if len(body.StatusCounts) != len(statuses) {
		t.Fatalf("want every status, zeros included (%d), got %+v", len(statuses), body.StatusCounts)
	}

	sum := 0
	for i, sc := range body.StatusCounts {
		if sc.Status != statuses[i].Key {
			t.Errorf("tab %d is %q, the configured order has %q", i, sc.Status, statuses[i].Key)
		}
		listed := decode[struct {
			Total int `json:"total"`
		}](t, h.get(t, fmt.Sprintf("/api/assets?%s&status=%s&limit=1", filter, sc.Status)))
		if sc.Count != listed.Total {
			t.Errorf("%s: the tab says %d and the list it opens has %d", sc.Status, sc.Count, listed.Total)
		}
		sum += sc.Count
	}

	all := decode[struct {
		Total int `json:"total"`
	}](t, h.get(t, "/api/assets?"+filter+"&limit=1"))
	if body.Total != all.Total || sum != all.Total {
		t.Errorf("the tabs add up to %d (total %d), the unfiltered-by-status list has %d",
			sum, body.Total, all.Total)
	}
	if all.Total != 3 {
		t.Errorf("the holder filter did not narrow: %d devices at the lab, want 3", all.Total)
	}
}

// A search narrows the counts the way it narrows the list, and an unknown
// category is the same 404 the list gives rather than a page of zeros.
func TestStatusCountsFollowTheSearchAndRefuseAnUnknownCategory(t *testing.T) {
	h := newHarness(t)
	h.putAt(t, h.locID, "001A2B3C4D01", model.StatusInStock)
	h.putAt(t, h.locID, "001A2B3C4D99", model.StatusRetired)

	body := decode[statusCountsBody](t, h.get(t, "/api/assets/status-counts?q=4D99"))
	if body.Total != 1 {
		t.Fatalf("search did not narrow the counts: %+v", body)
	}
	for _, sc := range body.StatusCounts {
		want := 0
		if sc.Status == model.StatusRetired {
			want = 1
		}
		if sc.Count != want {
			t.Errorf("%s: got %d, want %d", sc.Status, sc.Count, want)
		}
	}

	rec := h.get(t, "/api/assets/status-counts?category_id=nope")
	if rec.Code != http.StatusNotFound {
		t.Errorf("unknown category: want 404 like the list, got %d %s", rec.Code, rec.Body.String())
	}
	list := h.get(t, "/api/assets?category_id=nope")
	if list.Code != rec.Code {
		t.Errorf("the list answers %d and the counts %d for the same address", list.Code, rec.Code)
	}
}
