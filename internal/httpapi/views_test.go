package httpapi

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/klskk23/nexus-assets/internal/authz"
	"github.com/klskk23/nexus-assets/internal/views"
)

func createViewAs(t *testing.T, h *harness, token, name, query string) views.View {
	t.Helper()
	body, _ := json.Marshal(map[string]string{"name": name, "query": query})
	rec := h.doAs(t, token, http.MethodPost, "/api/me/views", string(body))
	if rec.Code != http.StatusCreated {
		t.Fatalf("create view %q: %d %s", name, rec.Code, rec.Body.String())
	}
	return decode[views.View](t, rec)
}

// A view is its owner's alone (033 decision 258). An ordinary account with no
// permissions keeps its own, and cannot list, rename or delete somebody
// else's -- and is told "not found", not "forbidden", so it cannot learn which
// ids are real either.
func TestSavedViewsBelongToTheirOwner(t *testing.T) {
	h := newHarness(t)
	clerk := h.asRole(t, authz.UserRoleID)

	mine := createViewAs(t, h, h.token, "维修中的路由器", "status=in_repair&category_id=c1")
	theirs := createViewAs(t, h, clerk, "我的", "owner_id=u2")

	if list := decode[[]views.View](t, h.doAs(t, clerk, http.MethodGet, "/api/me/views", "")); len(list) != 1 || list[0].ID != theirs.ID {
		t.Fatalf("the clerk sees exactly their own view, got %+v", list)
	}
	if list := decode[[]views.View](t, h.get(t, "/api/me/views")); len(list) != 1 || list[0].ID != mine.ID {
		t.Fatalf("the admin sees exactly their own view, got %+v", list)
	}

	for _, c := range []struct{ method, body string }{
		{http.MethodPatch, `{"name":"偷来的"}`},
		{http.MethodDelete, ""},
	} {
		rec := h.doAs(t, clerk, c.method, "/api/me/views/"+mine.ID, c.body)
		if rec.Code != http.StatusNotFound {
			t.Errorf("%s someone else's view: want 404, got %d %s", c.method, rec.Code, rec.Body.String())
		}
	}
	if list := decode[[]views.View](t, h.get(t, "/api/me/views")); len(list) != 1 || list[0].Name != "维修中的路由器" {
		t.Errorf("the owner's view was touched by someone else: %+v", list)
	}

	// The owner renames, refilters and deletes.
	rec := h.patch(t, "/api/me/views/"+mine.ID, `{"name":"  待修  ","query":"?status=in_repair&page=3"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("rename: %d %s", rec.Code, rec.Body.String())
	}
	if v := decode[views.View](t, rec); v.Name != "待修" || v.Query != "status=in_repair" {
		t.Errorf("rename should trim the name and drop the page: %+v", v)
	}
	if rec := h.do(t, http.MethodDelete, "/api/me/views/"+mine.ID, ""); rec.Code != http.StatusNoContent {
		t.Fatalf("delete: %d %s", rec.Code, rec.Body.String())
	}
	if list := decode[[]views.View](t, h.get(t, "/api/me/views")); len(list) != 0 {
		t.Errorf("deleted view still listed: %+v", list)
	}
}

// What a view keeps is what the list shows, not where somebody had paged to;
// and the refusals name the input they are about, in the caller's language.
func TestSavedViewsNormaliseAndRefuse(t *testing.T) {
	h := newHarness(t)

	v := createViewAs(t, h, h.token, "在库", "?status=in_stock&limit=100&page=2&q=&new=1&attr.mac=00")
	if v.Query != "attr.mac=00&status=in_stock" {
		t.Errorf("paging and empty keys should be dropped and keys sorted, got %q", v.Query)
	}

	for _, c := range []struct {
		name, body string
		status     int
		code       string
		field      string
	}{
		{"blank name", `{"name":"  ","query":"status=lost"}`, 422, CodeValidationFailed, "name"},
		{"long name", `{"name":"` + strings.Repeat("长", views.MaxName+1) + `","query":"status=lost"}`, 422, CodeValidationFailed, "name"},
		{"no filters", `{"name":"全部","query":"page=2&limit=50"}`, 422, CodeValidationFailed, "query"},
		{"same name", `{"name":"在库","query":"status=lost"}`, 409, CodeUniqueConflict, "name"},
		{"not json", `{`, 400, CodeValidationFailed, ""},
	} {
		rec := h.doLang(t, "en", http.MethodPost, "/api/me/views", c.body)
		if rec.Code != c.status {
			t.Errorf("%s: want %d, got %d %s", c.name, c.status, rec.Code, rec.Body.String())
			continue
		}
		env := decode[Envelope](t, rec)
		if env.Error.Code != c.code {
			t.Errorf("%s: want code %s, got %+v", c.name, c.code, env.Error)
		}
		if c.field != "" && env.Error.Fields[c.field] == "" {
			t.Errorf("%s: the refusal should hang off %s, got %+v", c.name, c.field, env.Error)
		}
		if strings.ContainsFunc(env.Error.Message, func(r rune) bool { return r >= 0x4e00 && r <= 0x9fff }) &&
			c.name != "same name" {
			t.Errorf("%s: an English request got Chinese: %q", c.name, env.Error.Message)
		}
	}

	// Renaming to another view's name is refused; renaming to its own is not.
	other := createViewAs(t, h, h.token, "丢失", "status=lost")
	if rec := h.patch(t, "/api/me/views/"+other.ID, `{"name":"在库"}`); rec.Code != http.StatusConflict {
		t.Errorf("rename onto a taken name: want 409, got %d %s", rec.Code, rec.Body.String())
	}
	if rec := h.patch(t, "/api/me/views/"+other.ID, `{"name":"丢失"}`); rec.Code != http.StatusOK {
		t.Errorf("rename to its own name: want 200, got %d %s", rec.Code, rec.Body.String())
	}
	if rec := h.patch(t, "/api/me/views/"+other.ID, `{}`); rec.Code != http.StatusBadRequest {
		t.Errorf("a patch that changes nothing: want 400, got %d", rec.Code)
	}
}

// A script looping on POST cannot grow the table without bound.
func TestSavedViewsAreCapped(t *testing.T) {
	h := newHarness(t)
	for i := range views.MaxPerOwner {
		createViewAs(t, h, h.token, "v"+strings.Repeat("x", i%10)+string(rune('a'+i%26))+string(rune('A'+i/26)), "status=lost")
	}
	rec := h.do(t, http.MethodPost, "/api/me/views", `{"name":"one more","query":"status=lost"}`)
	if rec.Code != http.StatusUnprocessableEntity {
		t.Errorf("past the cap: want 422, got %d %s", rec.Code, rec.Body.String())
	}
}

func TestSavedViewsNeedASignIn(t *testing.T) {
	h := newHarness(t)
	if rec := h.doAs(t, "", http.MethodGet, "/api/me/views", ""); rec.Code != http.StatusUnauthorized {
		t.Errorf("anonymous: want 401, got %d", rec.Code)
	}
}
