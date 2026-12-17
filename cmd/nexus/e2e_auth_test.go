package main

import (
	"net/http"
	"net/url"
	"testing"
)

// clerk creates an ordinary account and signs it in.
func (e *e2eApp) clerk(email string) *e2eClient {
	e.t.Helper()
	e.admin.must(http.StatusCreated, http.MethodPost, "/api/users", map[string]any{
		"email": email, "name": "仓管", "password": "clerk-password", "role_id": "role-user",
	})
	return e.login(email, "clerk-password")
}

// withKey is a client that authenticates with an API key instead.
func (e *e2eApp) withKey(secret string) *e2eClient {
	c := e.client()
	c.token = secret
	return c
}

// Decision 235: resetting a password takes every way in away from whoever
// held the account, API keys included. The reset only bumped the token
// version and revoked sessions; a key minted with a stolen session -- no
// permission needed, no expiry required -- kept working.
func TestE2EPasswordResetRevokesAPIKeys(t *testing.T) {
	e := newE2E(t)
	clerk := e.clerk("clerk@example.com")
	secret := clerk.must(http.StatusCreated, http.MethodPost, "/api/api-keys",
		map[string]any{"name": "script", "days": 0}).str("secret")
	script := e.withKey(secret)
	script.must(http.StatusOK, http.MethodGet, "/api/me", nil)

	e.admin.must(http.StatusOK, http.MethodPost, "/api/users/"+clerk.userID+"/password",
		map[string]any{"password": "new-clerk-password"})

	if res := script.do(http.MethodGet, "/api/me", nil); res.status != http.StatusUnauthorized {
		t.Errorf("the key should stop working with the reset: %s", res)
	}
	if res := clerk.do(http.MethodGet, "/api/me", nil); res.status != http.StatusUnauthorized {
		t.Errorf("so should the session token: %s", res)
	}
	e.login("clerk@example.com", "new-clerk-password")
}

// refreshCookie reads the client's current refresh token out of its jar.
func (c *e2eClient) refreshCookie() string {
	c.t.Helper()
	u, err := url.Parse(c.base + "/api/auth/refresh")
	if err != nil {
		c.t.Fatal(err)
	}
	for _, ck := range c.http.Jar.Cookies(u) {
		if ck.Name == "nexus_refresh" {
			return ck.Value
		}
	}
	c.t.Fatal("no refresh cookie")
	return ""
}

// refreshWith presents a given refresh token, as a second copy of it would.
func (e *e2eApp) refreshWith(token string) e2eResp {
	e.t.Helper()
	c := e.client()
	u, err := url.Parse(e.srv.URL)
	if err != nil {
		e.t.Fatal(err)
	}
	c.http.Jar.SetCookies(u, []*http.Cookie{{Name: "nexus_refresh", Value: token, Path: "/"}})
	return c.do(http.MethodPost, "/api/auth/refresh", nil)
}

// E2: sessions. A refresh token is spent once; presenting a spent one ends the
// whole line of sessions it came from; and guessing a password is slowed.
func TestE2ESessionsAndSignIn(t *testing.T) {
	e := newE2E(t)
	clerk := e.clerk("clerk@example.com")

	first := clerk.refreshCookie()
	next := clerk.must(http.StatusOK, http.MethodPost, "/api/auth/refresh", nil)
	if next.str("token") == "" {
		t.Fatalf("a refresh returns a new access token: %s", next)
	}
	second := clerk.refreshCookie()
	if second == first {
		t.Fatal("the refresh token rotates")
	}
	if res := e.refreshWith(first); res.status != http.StatusUnauthorized {
		t.Fatalf("a spent refresh token is refused: %s", res)
	}
	if res := e.refreshWith(second); res.status != http.StatusUnauthorized {
		t.Errorf("and the replay ends the line it came from, the latest included: %s", res)
	}

	for i := 0; i < 10; i++ {
		e.client().must(http.StatusUnauthorized, http.MethodPost, "/api/auth/login",
			map[string]string{"email": "clerk@example.com", "password": "guess"})
	}
	limited := e.client().do(http.MethodPost, "/api/auth/login",
		map[string]string{"email": "clerk@example.com", "password": "clerk-password"})
	if limited.status != http.StatusTooManyRequests || limited.header.Get("Retry-After") == "" {
		t.Errorf("the eleventh attempt in the window waits: %s", limited)
	}

	plain := e.client().do(http.MethodPost, "/api/auth/login", e2eRaw{
		body: []byte(`{"email":"admin@example.com","password":"test-password-only"}`), contentType: "text/plain"})
	if plain.status != http.StatusUnsupportedMediaType {
		t.Errorf("a text/plain sign-in is refused: %s", plain)
	}
	page := e.client().do(http.MethodGet, "/", nil)
	if page.status != http.StatusOK || page.header.Get("Content-Security-Policy") == "" ||
		page.header.Get("X-Frame-Options") != "DENY" {
		t.Errorf("the app itself is served with the security headers: %d %v", page.status, page.header)
	}
}

// E1: the administrator boundary, through real sign-ins. Somebody trusted
// with accounts and roles is still not an administrator.
func TestE2EOnlyAnAdministratorActsOnAdministrators(t *testing.T) {
	e := newE2E(t)
	a := e.admin
	role := a.must(http.StatusCreated, http.MethodPost, "/api/roles", map[string]any{
		"name": "人事", "permissions": []string{"user.manage", "role.manage"},
	}).str("id")
	a.must(http.StatusCreated, http.MethodPost, "/api/users", map[string]any{
		"email": "hr@example.com", "name": "人事", "password": "hr-password-1", "role_id": role,
	})
	hr := e.login("hr@example.com", "hr-password-1")

	for _, c := range []struct {
		name, method, path string
		body               any
	}{
		{"create an administrator", http.MethodPost, "/api/users",
			map[string]any{"email": "x@example.com", "password": "x-password-1", "role_id": "role-admin"}},
		{"reset the administrator's password", http.MethodPost, "/api/users/" + a.userID + "/password",
			map[string]any{"password": "taken-over-1"}},
		{"disable the administrator", http.MethodPatch, "/api/users/" + a.userID, map[string]any{"disable": true}},
		{"widen one's own role", http.MethodPatch, "/api/roles/" + role,
			map[string]any{"permissions": []string{"user.manage", "role.manage", "audit.read"}}},
	} {
		if res := hr.do(c.method, c.path, c.body); res.status != http.StatusForbidden {
			t.Errorf("%s: want 403, got %s", c.name, res)
		}
	}
	e.login(e2eAdminEmail, e2eAdminPassword)
	hr.must(http.StatusCreated, http.MethodPost, "/api/users",
		map[string]any{"email": "clerk@example.com", "password": "clerk-password", "role_id": "role-user"})
}
