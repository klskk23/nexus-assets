package httpapi

import (
	"encoding/json"
	"net/http"
	"testing"

	"github.com/klskk23/nexus-assets/internal/authz"
)

// Decision 234: only an administrator acts on administrators. Before it,
// user.manage could create an admin account or reset an admin's password and
// sign in as them, and role.manage could grant its own role every switch.
func TestOnlyAnAdministratorActsOnAdministrators(t *testing.T) {
	h := newHarness(t)
	role := func(name string, perms ...authz.Permission) (id, token string) {
		r, err := h.roles.Create(h.ctx, authz.CreateInput{Name: name, Permissions: perms})
		if err != nil {
			t.Fatal(err)
		}
		return r.ID, h.asRole(t, r.ID)
	}
	_, hr := role("人事", authz.UserManage)
	_, both := role("人事主管", authz.UserManage, authz.RoleManage)
	grantorRole, grantor := role("授权员", authz.RoleManage)
	otherRole, _ := role("仓管", authz.AssetCreate)
	clerk := makeClerk(t, h, "clerk@example.com")
	admin := h.userID
	selfID := func(token string) string {
		var me struct {
			ID string `json:"id"`
		}
		if err := json.Unmarshal(h.doAs(t, token, http.MethodGet, "/api/me", "").Body.Bytes(), &me); err != nil {
			t.Fatal(err)
		}
		return me.ID
	}

	for _, c := range []struct {
		name, token, method, path, body string
		want                            int
	}{
		// Creating an account binds a role, and binding a role is role.manage's.
		{"user.manage alone cannot create an account", hr, http.MethodPost, "/api/users",
			`{"email":"a@example.com","password":"correct-horse","role_id":"role-user"}`, http.StatusForbidden},
		{"nor create an administrator", both, http.MethodPost, "/api/users",
			`{"email":"b@example.com","password":"correct-horse","role_id":"role-admin"}`, http.StatusForbidden},
		{"an ordinary account still can be created", both, http.MethodPost, "/api/users",
			`{"email":"c@example.com","password":"correct-horse","role_id":"role-user"}`, http.StatusCreated},
		{"no resetting an administrator's password", both, http.MethodPost, "/api/users/" + admin + "/password",
			`{"password":"taken-over-now"}`, http.StatusForbidden},
		{"an ordinary account's password can be reset", both, http.MethodPost, "/api/users/" + clerk + "/password",
			`{"password":"fresh-password"}`, http.StatusOK},
		{"no disabling an administrator", both, http.MethodPatch, "/api/users/" + admin, `{"disable":true}`, http.StatusForbidden},
		{"no renaming an administrator", both, http.MethodPatch, "/api/users/" + admin, `{"name":"x"}`, http.StatusForbidden},
		{"no demoting an administrator", grantor, http.MethodPatch, "/api/users/" + admin + "/role", `{"role_id":"role-user"}`, http.StatusForbidden},
		{"no promoting anybody to administrator", grantor, http.MethodPatch, "/api/users/" + clerk + "/role", `{"role_id":"role-admin"}`, http.StatusForbidden},
		// Already refused by the self-demotion guard (a conflict, not a
		// permission): nobody rebinds their own account.
		{"no moving oneself to another role", grantor, http.MethodPatch, "/api/users/" + selfID(grantor) + "/role", `{"role_id":"` + otherRole + `"}`, http.StatusConflict},
		{"no changing one's own role", grantor, http.MethodPatch, "/api/roles/" + grantorRole, `{"permissions":["user.manage","role.manage"]}`, http.StatusForbidden},
		{"another role can be changed", grantor, http.MethodPatch, "/api/roles/" + otherRole, `{"permissions":["asset.create","asset.update"]}`, http.StatusOK},
		{"an ordinary account can be moved between ordinary roles", grantor, http.MethodPatch, "/api/users/" + clerk + "/role", `{"role_id":"` + otherRole + `"}`, http.StatusOK},
		// And the administrator can do all of it.
		{"the administrator creates an administrator", h.token, http.MethodPost, "/api/users",
			`{"email":"d@example.com","password":"correct-horse","role_id":"role-admin"}`, http.StatusCreated},
	} {
		rec := h.doAs(t, c.token, c.method, c.path, c.body)
		if rec.Code != c.want {
			t.Errorf("%s: want %d, got %d %s", c.name, c.want, rec.Code, rec.Body.String())
		}
	}
	if u, _ := h.users.Get(h.ctx, admin); u.Status != "active" || u.Name != "管理员" {
		t.Errorf("the administrator was changed by refused requests: %+v", u)
	}
}
