package main

import (
	"bytes"
	"encoding/csv"
	"fmt"
	"mime/multipart"
	"net/http"
	"net/url"
	"strings"
	"testing"
)

// unbind takes a field off a category through the confirmation 031 requires.
func (c *e2eClient) unbind(categoryID, fieldID string) {
	c.t.Helper()
	path := "/api/categories/" + categoryID + "/bindings/" + fieldID
	token := c.must(http.StatusOK, http.MethodPost, path+"/unbind-preview", "{}").str("confirmation_token")
	c.must(http.StatusNoContent, http.MethodDelete, path, map[string]any{"confirmation_token": token})
}

// deleteField deletes a field the way the editor will: preview, then confirm.
func (c *e2eClient) deleteField(fieldID string) e2eObj {
	c.t.Helper()
	preview := c.must(http.StatusOK, http.MethodPost, "/api/fields/"+fieldID+"/delete-preview", "{}").json()
	c.must(http.StatusNoContent, http.MethodDelete, "/api/fields/"+fieldID,
		map[string]any{"confirmation_token": preview.str("confirmation_token")})
	return preview
}

func (c *e2eClient) found(q string) float64 {
	c.t.Helper()
	return c.must(http.StatusOK, http.MethodGet, "/api/assets?q="+url.QueryEscape(q), nil).json().num("total")
}

// E4: two categories each define a field under the same key, and nothing
// done to one -- searching, switching search off and on, unbinding,
// deleting -- touches the other's data.
func TestE2ESameKeyFieldsInTwoCategoriesStayApart(t *testing.T) {
	e := newE2E(t)
	w := e.world()
	a := e.admin
	switches := a.must(http.StatusCreated, http.MethodPost, "/api/categories",
		map[string]any{"code": "SW", "name": "交换机"}).str("id")
	a.must(http.StatusCreated, http.MethodPost, "/api/fields", map[string]any{
		"key": "rack", "label": "路由器机柜", "type": "text", "searchable": true, "category_ids": []string{w.category},
	})
	switchRack := a.must(http.StatusCreated, http.MethodPost, "/api/fields", map[string]any{
		"key": "rack", "label": "交换机机柜", "type": "text", "category_ids": []string{switches},
	}).str("id")
	router := e.asset(w, w.category, map[string]any{"rack": "R-RT-01"})
	e.asset(w, switches, map[string]any{"rack": "R-SW-01"})

	if a.found("R-RT-01") != 1 || a.found("R-SW-01") != 0 {
		t.Fatal("only the router's rack is searchable to begin with")
	}
	for _, on := range []bool{true, false} {
		a.must(http.StatusOK, http.MethodPatch, "/api/fields/"+switchRack, map[string]any{"searchable": on})
		if a.found("R-RT-01") != 1 {
			t.Fatalf("switching the switch rack's search to %v lost the router's", on)
		}
		want := 0.0
		if on {
			want = 1
		}
		if got := a.found("R-SW-01"); got != want {
			t.Errorf("switch rack searchable=%v: found %v", on, got)
		}
	}

	a.unbind(switches, switchRack)
	if preview := a.deleteField(switchRack); preview.num("archived") != 1 {
		t.Errorf("the switch's archived rack is the one value that goes: %v", preview)
	}
	got := a.must(http.StatusOK, http.MethodGet, "/api/assets/"+router.str("id"), nil).obj("asset")
	if got.obj("attrs")["rack"] != "R-RT-01" || a.found("R-RT-01") != 1 {
		t.Errorf("the router's rack must be untouched by deleting the switch's field: %v", got)
	}
}

// E5: devices go only where there is somewhere to go, holders in use cannot be
// removed, and a refused move says why.
func TestE2ETransfersAndHolders(t *testing.T) {
	e := newE2E(t)
	w := e.world()
	a := e.admin
	a.must(http.StatusCreated, http.MethodPost, "/api/fields", map[string]any{
		"key": "mac", "label": "MAC", "type": "mac", "is_unique": true, "required": true, "category_ids": []string{w.category},
	})
	id := e.asset(w, w.category, map[string]any{"mac": "00:1A:2B:3C:4D:01"}).str("id")

	bogus := a.do(http.MethodPost, "/api/assets", map[string]any{
		"category_id": w.category, "status": "bogus", "owner_id": a.userID,
		"holder_type": "entity", "holder_id": w.warehouse, "attrs": map[string]any{"mac": "00:1A:2B:3C:4D:02"},
	})
	if bogus.status != http.StatusUnprocessableEntity || bogus.json().obj("error").obj("fields").str("status") == "" {
		t.Errorf("a device cannot start in a status that does not exist: %s", bogus)
	}

	nowhere := a.do(http.MethodPost, "/api/transfers", map[string]any{
		"asset_ids": []string{id}, "to_holder_type": "entity", "to_holder_id": "does-not-exist",
	})
	if nowhere.status != http.StatusUnprocessableEntity {
		t.Errorf("a transfer to a holder that does not exist is refused: %s", nowhere)
	}

	lab := a.must(http.StatusCreated, http.MethodPost, "/api/holders",
		map[string]any{"type": "location", "name": "实验室"}).str("id")
	a.must(http.StatusCreated, http.MethodPost, "/api/transfers", map[string]any{
		"asset_ids": []string{id}, "to_holder_type": "entity", "to_holder_id": lab,
	})
	if res := a.do(http.MethodDelete, "/api/holders/"+lab, nil); res.status != http.StatusConflict {
		t.Errorf("a holder with a device on it cannot be deleted: %s", res)
	}
	a.must(http.StatusCreated, http.MethodPost, "/api/transfers", map[string]any{
		"asset_ids": []string{id}, "to_status": "in_stock", "check_in": true,
	})
	a.must(http.StatusNoContent, http.MethodDelete, "/api/holders/"+lab, nil)

	a.must(http.StatusCreated, http.MethodPost, "/api/transfers",
		map[string]any{"asset_ids": []string{id}, "to_status": "retired"})
	back := a.do(http.MethodPost, "/api/transfers",
		map[string]any{"asset_ids": []string{id}, "to_status": "in_stock", "check_in": true})
	if back.status != http.StatusUnprocessableEntity || back.errorCode() != "illegal_transition" ||
		!strings.Contains(back.json().obj("error").obj("fields").str("to_status"), "终态") {
		t.Errorf("a retired device stays retired, and the refusal says why: %s", back)
	}
}

// upload sends a CSV to an import endpoint as the import dialog does.
func (c *e2eClient) upload(path, categoryID, body string) e2eResp {
	c.t.Helper()
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	if err := mw.WriteField("category_id", categoryID); err != nil {
		c.t.Fatal(err)
	}
	fw, err := mw.CreateFormFile("file", "devices.csv")
	if err != nil {
		c.t.Fatal(err)
	}
	if _, err := fw.Write([]byte(body)); err != nil {
		c.t.Fatal(err)
	}
	if err := mw.Close(); err != nil {
		c.t.Fatal(err)
	}
	return c.do(http.MethodPost, path, e2eRaw{body: buf.Bytes(), contentType: mw.FormDataContentType()})
}

// sheet fills the category's own import template with rows given by column
// key, so the test writes no header of its own.
func (c *e2eClient) sheet(categoryID string, rows []map[string]string) string {
	c.t.Helper()
	tpl := string(c.must(http.StatusOK, http.MethodGet, "/api/categories/"+categoryID+"/import-template.csv", nil).body)
	tpl = strings.TrimPrefix(tpl, "\ufeff")
	lines := strings.SplitN(strings.TrimRight(tpl, "\r\n"), "\n", 3)
	keys := strings.Split(strings.TrimRight(lines[1], "\r"), ",")
	var buf strings.Builder
	buf.WriteString(lines[0] + "\n" + lines[1] + "\n")
	cw := csv.NewWriter(&buf)
	for _, r := range rows {
		rec := make([]string, len(keys))
		for i, k := range keys {
			rec[i] = r[k]
		}
		if err := cw.Write(rec); err != nil {
			c.t.Fatal(err)
		}
	}
	cw.Flush()
	return buf.String()
}

// E6: an import of more than a list page goes in whole and comes out whole,
// and a holder name two holders share is refused rather than guessed.
func TestE2EImportAndExportCarryEveryRow(t *testing.T) {
	e := newE2E(t)
	w := e.world()
	a := e.admin
	a.must(http.StatusCreated, http.MethodPost, "/api/fields", map[string]any{
		"key": "mac", "label": "MAC", "type": "mac", "is_unique": true, "required": true, "category_ids": []string{w.category},
	})
	a.must(http.StatusCreated, http.MethodPost, "/api/fields", map[string]any{
		"key": "po", "label": "采购单", "type": "number", "searchable": true, "category_ids": []string{w.category},
	})

	var rows []map[string]string
	for i := 0; i < 250; i++ {
		rows = append(rows, map[string]string{
			"holder": "上海仓库", "mac": fmt.Sprintf("02:00:00:00:%02X:%02X", i/256, i%256),
			"po": fmt.Sprint(4500012300 + i),
		})
	}
	if res := a.upload("/api/import/commit", w.category, a.sheet(w.category, rows)); res.status != http.StatusCreated {
		t.Fatalf("import: %s", res)
	}

	export := string(a.must(http.StatusOK, http.MethodGet, "/api/export.csv?category_id="+w.category, nil).body)
	if n := len(strings.Split(strings.TrimSpace(export), "\n")) - 1; n != 250 {
		t.Errorf("export carries %d rows of 250", n)
	}
	if !strings.Contains(export, ",4500012345") || strings.Contains(export, "e+09") {
		t.Errorf("numbers export as entered, not in exponent form")
	}
	if a.found("4500012345") != 1 {
		t.Error("a number is found by the digits that were typed")
	}

	for _, company := range []string{"A公司", "B公司"} {
		c := a.must(http.StatusCreated, http.MethodPost, "/api/holders",
			map[string]any{"type": "company", "name": company}).str("id")
		a.must(http.StatusCreated, http.MethodPost, "/api/holders",
			map[string]any{"type": "location", "name": "机房", "parent_id": c})
	}
	preview := a.upload("/api/import/preview", w.category, a.sheet(w.category, []map[string]string{
		{"holder": "机房", "mac": "02:00:00:00:FF:01"},
	})).json()
	row := preview["rows"].([]any)[0].(map[string]any)
	if row["status"] != "error" || row["fields"].(map[string]any)["holder"] == nil {
		t.Errorf("a holder name two holders share is refused on its row: %v", preview)
	}
}
