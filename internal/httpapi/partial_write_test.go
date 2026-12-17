package httpapi

import (
	"net/http"
	"testing"

	"github.com/klskk23/nexus-assets/internal/authz"
	"github.com/klskk23/nexus-assets/internal/holder"
	"github.com/klskk23/nexus-assets/internal/model"
)

// Decision 247: a request that will be refused in part writes nothing.
//
// PATCH /holders/:id renamed first and checked the default-stock permission
// second, so the rename was committed, the answer was 403, and the audit log
// never heard of it.
func TestHolderPatchRefusedInPartChangesNothing(t *testing.T) {
	h := newHarness(t)
	role, err := h.roles.Create(h.ctx, authz.CreateInput{Name: "改名员", Permissions: []authz.Permission{authz.HolderUpdate}})
	if err != nil {
		t.Fatal(err)
	}
	renamer := h.asRole(t, role.ID)
	other, err := h.holders.Create(h.ctx, holder.CreateInput{Type: model.EntityLocation, Name: "北京仓库"})
	if err != nil {
		t.Fatal(err)
	}
	if rec := h.doAs(t, renamer, http.MethodPatch, "/api/holders/"+other.ID,
		`{"name":"改了名","is_default_stock":true}`); rec.Code != http.StatusForbidden {
		t.Fatalf("want 403, got %d %s", rec.Code, rec.Body.String())
	}
	if got, _ := h.holders.Get(h.ctx, other.ID); got.Name != "北京仓库" {
		t.Errorf("a refused request renamed the holder to %q", got.Name)
	}

	// The same with a refusal from the domain: a company cannot be where
	// check-ins return to, and that refusal must not leave a rename behind.
	company, err := h.holders.Create(h.ctx, holder.CreateInput{Type: model.EntityCompany, Name: "XX 集团"})
	if err != nil {
		t.Fatal(err)
	}
	if rec := h.patch(t, "/api/holders/"+company.ID, `{"name":"改了名","is_default_stock":true}`); rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("want 422, got %d %s", rec.Code, rec.Body.String())
	}
	if got, _ := h.holders.Get(h.ctx, company.ID); got.Name != "XX 集团" {
		t.Errorf("a refused request renamed the company to %q", got.Name)
	}
}

// PATCH /users/:id applied the disable and then refused the empty name.
func TestUserPatchRefusedInPartChangesNothing(t *testing.T) {
	h := newHarness(t)
	id := makeClerk(t, h, "clerk@example.com")
	if rec := h.patch(t, "/api/users/"+id, `{"disable":true,"name":"  "}`); rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("want 422, got %d %s", rec.Code, rec.Body.String())
	}
	if u, _ := h.users.Get(h.ctx, id); u.Status != model.UserActive {
		t.Errorf("a refused request disabled the account (status %s)", u.Status)
	}
}
