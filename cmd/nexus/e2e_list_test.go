package main

import (
	"net/http"
	"net/url"
	"testing"
)

// statusCounts reads the list page's tabs for one filter.
func (c *e2eClient) statusCounts(filter string) (map[string]float64, float64) {
	c.t.Helper()
	res := c.must(http.StatusOK, http.MethodGet, "/api/assets/status-counts?"+filter, nil).json()
	out := map[string]float64{}
	for _, it := range res["status_counts"].([]any) {
		o := e2eObj(it.(map[string]any))
		out[o.str("status")] = o.num("count")
	}
	return out, res.num("total")
}

// E7 (033 decision 257). The tabs over the asset list follow the stock as it
// moves: a device sent to repair leaves one tab and lands on another, the
// other filters narrow every tab, and a clerk with no permissions reads the
// same numbers as the administrator -- the list is open to everyone, so its
// tabs must be too.
func TestE2EStatusTabsFollowTheStock(t *testing.T) {
	e := newE2E(t)
	w := e.world()
	a := e.admin
	other := a.must(http.StatusCreated, http.MethodPost, "/api/categories",
		map[string]any{"code": "SW", "name": "交换机"}).str("id")

	var routers []string
	for range 3 {
		routers = append(routers, e.asset(w, w.category, map[string]any{}).str("id"))
	}
	e.asset(w, other, map[string]any{})

	a.must(http.StatusCreated, http.MethodPost, "/api/transfers",
		map[string]any{"asset_ids": []string{routers[0]}, "to_status": "in_repair"})

	// The device page counts the days from the event that sent it there.
	detail := a.must(http.StatusOK, http.MethodGet, "/api/assets/"+routers[0], nil).json()
	if detail.str("status_since") == "" || detail.obj("asset").str("status") != "in_repair" {
		t.Errorf("a device in repair says since when: %v", detail)
	}

	inRouters := "category_id=" + url.QueryEscape(w.category)
	counts, total := a.statusCounts(inRouters + "&status=in_stock")
	if counts["in_stock"] != 2 || counts["in_repair"] != 1 || total != 3 {
		t.Errorf("routers: want 2 in stock and 1 in repair of 3, got %v total %v", counts, total)
	}
	if _, ok := counts["retired"]; !ok {
		t.Errorf("a status nobody is in still gets a tab: %v", counts)
	}
	list := a.must(http.StatusOK, http.MethodGet, "/api/assets?"+inRouters+"&status=in_repair", nil).json()
	if list.num("total") != counts["in_repair"] {
		t.Errorf("the repair tab says %v and its list has %v", counts["in_repair"], list.num("total"))
	}

	everything, all := a.statusCounts("")
	if everything["in_stock"] != 3 || all != 4 {
		t.Errorf("unfiltered: want 3 in stock of 4, got %v total %v", everything, all)
	}

	clerk := e.clerk("clerk@example.com")
	seen, seenTotal := clerk.statusCounts(inRouters)
	if seenTotal != total || seen["in_repair"] != counts["in_repair"] {
		t.Errorf("a clerk reads other numbers: %v %v", seen, seenTotal)
	}
}

// E8 (033 decision 258). Saved views travel with the account: made in one
// sign-in, there in the next; invisible and untouchable to anyone else; and
// what comes back is something the list can be opened with.
func TestE2ESavedViewsBelongToTheAccount(t *testing.T) {
	e := newE2E(t)
	w := e.world()
	e.asset(w, w.category, map[string]any{})

	clerk := e.clerk("clerk@example.com")
	made := clerk.must(http.StatusCreated, http.MethodPost, "/api/me/views", map[string]any{
		"name": "路由器在库", "query": "category_id=" + w.category + "&status=in_stock&page=4",
	}).json()

	// Another sign-in -- another machine, as far as the server can tell.
	again := e.login("clerk@example.com", "clerk-password")
	views := again.must(http.StatusOK, http.MethodGet, "/api/me/views", nil).list()
	if len(views) != 1 || views[0].str("id") != made.str("id") {
		t.Fatalf("the view should follow the account to a new sign-in, got %v", views)
	}
	opened := again.must(http.StatusOK, http.MethodGet, "/api/assets?"+views[0].str("query"), nil).json()
	if opened.num("total") != 1 {
		t.Errorf("opening the saved filters should list the one device, got %s", opened)
	}

	if mine := e.admin.must(http.StatusOK, http.MethodGet, "/api/me/views", nil).list(); len(mine) != 0 {
		t.Errorf("the administrator sees the clerk's views: %v", mine)
	}
	if res := e.admin.do(http.MethodDelete, "/api/me/views/"+made.str("id"), nil); res.status != http.StatusNotFound {
		t.Errorf("not even an administrator deletes someone else's view: %s", res)
	}

	again.must(http.StatusOK, http.MethodPatch, "/api/me/views/"+made.str("id"), map[string]any{"name": "在库"})
	again.must(http.StatusNoContent, http.MethodDelete, "/api/me/views/"+made.str("id"), nil)
	if left := clerk.must(http.StatusOK, http.MethodGet, "/api/me/views", nil).list(); len(left) != 0 {
		t.Errorf("deleted in one sign-in, still there in the other: %v", left)
	}
}
