package httpapi

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

// Decision 239: behind the reverse proxy README.md describes, the request the
// server sees is plain HTTP and X-Forwarded-Proto says https. The refresh
// cookie read that header (isTLS); the OIDC state cookie looked only at
// Request.TLS, so it was never Secure in exactly the deployment that
// recommends a proxy.
func TestOIDCStateCookieIsSecureBehindATLSProxy(t *testing.T) {
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodGet, "/api/auth/oidc/start", nil)
	c.Request.Header.Set("X-Forwarded-Proto", "https")
	setStateCookie(c, "state-value", 600)
	if cookie := rec.Header().Get("Set-Cookie"); !strings.Contains(cookie, "Secure") {
		t.Errorf("want a Secure cookie, got %q", cookie)
	}
}
