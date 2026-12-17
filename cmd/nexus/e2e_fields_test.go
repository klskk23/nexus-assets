package main

import (
	"fmt"
	"net/http"
	"net/url"
	"testing"
)

// E3 (decision 241): the developer's report, end to end.
//
// A computed field reaches every device it is bound over, so the moment it is
// bound to a category with devices, each of them holds a value for it.
// Unbinding keeps those values as read-only archived attributes. Before 241
// the delete that followed was refused with "N devices still hold a value --
// unbind instead", although nothing was bound any more and nothing anywhere
// could remove an archived value: a computed field that had ever reached a
// device could never be deleted.
func TestE2EUnboundComputedFieldCanBeDeletedWithItsArchivedValues(t *testing.T) {
	e := newE2E(t)
	w := e.world()
	a := e.admin

	a.must(http.StatusCreated, http.MethodPost, "/api/fields", map[string]any{
		"key": "mac", "label": "MAC", "type": "mac", "is_unique": true, "required": true,
		"category_ids": []string{w.category},
	})
	calc := a.must(http.StatusCreated, http.MethodPost, "/api/fields", map[string]any{
		"key": "serial", "label": "编号", "type": "computed", "searchable": true,
		"options":      map[string]any{"template": "hex2dec(attrs.mac)"},
		"category_ids": []string{w.category},
	}).str("id")

	var devices []e2eObj
	for i := 1; i <= 3; i++ {
		devices = append(devices, e.asset(w, w.category,
			map[string]any{"mac": fmt.Sprintf("00:1A:2B:3C:4D:%02X", i)}))
	}
	serial, _ := devices[0].obj("attrs")["serial"].(string)
	if serial == "" {
		t.Fatalf("the computed field should have been filled in on create: %v", devices[0])
	}
	found := a.must(http.StatusOK, http.MethodGet, "/api/assets?q="+url.QueryEscape(serial), nil)
	if n := found.json().num("total"); n != 1 {
		t.Fatalf("the computed value should be searchable before unbinding, found %v", n)
	}

	// Unbind, through the confirmation 031 requires.
	binding := "/api/categories/" + w.category + "/bindings/" + calc
	token := a.must(http.StatusOK, http.MethodPost, binding+"/unbind-preview", "{}").str("confirmation_token")
	a.must(http.StatusNoContent, http.MethodDelete, binding, map[string]any{"confirmation_token": token})

	before := a.must(http.StatusOK, http.MethodGet, "/api/assets/"+devices[0].str("id"), nil).obj("asset")
	if before.obj("archived_attrs")["serial"] != serial {
		t.Fatalf("unbinding keeps the value as an archived attribute: %v", before)
	}

	// Deleting without confirming is refused, and says why: there is data to
	// lose, not a binding to remove.
	refused := a.must(http.StatusConflict, http.MethodDelete, "/api/fields/"+calc, nil)
	if refused.errorCode() != "confirmation_required" {
		t.Fatalf("deleting an unbound field with archived values should ask for confirmation, got %s", refused)
	}

	preview := a.must(http.StatusOK, http.MethodPost, "/api/fields/"+calc+"/delete-preview", "{}").json()
	if preview.num("archived") != 3 {
		t.Fatalf("the preview should count the three devices whose archived value goes: %v", preview)
	}
	a.must(http.StatusNoContent, http.MethodDelete, "/api/fields/"+calc,
		map[string]any{"confirmation_token": preview.str("confirmation_token")})

	for _, f := range a.must(http.StatusOK, http.MethodGet, "/api/fields", nil).list() {
		if f.str("id") == calc {
			t.Fatal("the field should be gone")
		}
	}
	after := a.must(http.StatusOK, http.MethodGet, "/api/assets/"+devices[0].str("id"), nil).obj("asset")
	if _, ok := after.obj("archived_attrs")["serial"]; ok {
		t.Errorf("the archived value should have gone with the field: %v", after)
	}
	if _, ok := after.obj("attrs")["serial"]; ok {
		t.Errorf("the value should be gone from attrs too: %v", after)
	}
	if after.num("version") != before.num("version")+1 {
		t.Errorf("removing a value is a change to the device: version %v -> %v",
			before.num("version"), after.num("version"))
	}
	if n := a.must(http.StatusOK, http.MethodGet, "/api/assets?q="+url.QueryEscape(serial), nil).json().num("total"); n != 0 {
		t.Errorf("a deleted field's value should no longer be found, found %v", n)
	}

	// Not traceless: the audit entry of the delete carries every value it took.
	entries := a.must(http.StatusOK, http.MethodGet,
		"/api/audit?target_type=field&action=delete&target_id="+calc, nil).list()
	if len(entries) != 1 {
		t.Fatalf("one audit entry for the delete, got %d", len(entries))
	}
	purged, _ := entries[0].obj("before")["purged_values"].([]any)
	if len(purged) != 3 || purged[0].(map[string]any)["value"] != serial {
		t.Errorf("the audit entry should hold the three removed values: %v", entries[0])
	}
}

// A field that is still bound is not "retired": the refusal still says to
// unbind it first, and no preview can turn that into a purge.
func TestE2EBoundFieldWithValuesIsStillRefused(t *testing.T) {
	e := newE2E(t)
	w := e.world()
	a := e.admin
	note := a.must(http.StatusCreated, http.MethodPost, "/api/fields", map[string]any{
		"key": "rack", "label": "机柜", "type": "text", "category_ids": []string{w.category},
	}).str("id")
	e.asset(w, w.category, map[string]any{"rack": "A-01"})

	refused := a.must(http.StatusConflict, http.MethodDelete, "/api/fields/"+note, nil)
	if refused.errorCode() != "reference_blocked" || refused.json().obj("error").num("total") != 1 {
		t.Fatalf("a bound field holding a value should be refused with its blockers: %s", refused)
	}
	preview := a.must(http.StatusConflict, http.MethodPost, "/api/fields/"+note+"/delete-preview", "{}")
	if preview.errorCode() != "reference_blocked" {
		t.Fatalf("the preview of a bound field holding values should refuse the same way: %s", preview)
	}
}
