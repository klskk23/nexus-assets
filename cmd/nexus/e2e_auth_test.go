package main

import (
	"net/http"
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
