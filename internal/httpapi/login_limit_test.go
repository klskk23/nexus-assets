package httpapi

import (
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"
)

func (h *harness) login(t *testing.T, email, password, ip string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, "/api/auth/login",
		strings.NewReader(`{"email":"`+email+`","password":"`+password+`"}`))
	req.Header.Set("Content-Type", "application/json")
	req.RemoteAddr = ip + ":40000"
	rec := httptest.NewRecorder()
	h.router.ServeHTTP(rec, req)
	return rec
}

// Decision 238: guessing a password is slowed to ten tries per address per
// fifteen minutes. There was no limit at all.
func TestLoginIsLimitedPerAddress(t *testing.T) {
	h := newHarness(t)
	for i := 0; i < 10; i++ {
		if rec := h.login(t, "admin@example.com", "wrong-guess", "192.0.2.1"); rec.Code != http.StatusUnauthorized {
			t.Fatalf("attempt %d: %d %s", i+1, rec.Code, rec.Body.String())
		}
	}
	rec := h.login(t, "admin@example.com", "correct-horse", "192.0.2.2")
	if rec.Code != http.StatusTooManyRequests {
		t.Fatalf("the eleventh attempt in the window is refused even when right, got %d %s", rec.Code, rec.Body.String())
	}
	if rec.Header().Get("Retry-After") == "" {
		t.Error("the refusal says when to try again")
	}
	// Other addresses are not punished for one under attack.
	makeClerk(t, h, "clerk@example.com")
	if rec := h.login(t, "clerk@example.com", "correct-horse", "192.0.2.1"); rec.Code != http.StatusOK {
		t.Errorf("another address still signs in: %d %s", rec.Code, rec.Body.String())
	}
}

// One source trying many addresses is slowed too: fifty failures per IP.
func TestLoginIsLimitedPerSource(t *testing.T) {
	h := newHarness(t)
	for i := 0; i < 50; i++ {
		email := "nobody" + string(rune('a'+i%26)) + string(rune('a'+i/26)) + "@example.com"
		if rec := h.login(t, email, "guess", "198.51.100.7"); rec.Code != http.StatusUnauthorized {
			t.Fatalf("attempt %d: %d %s", i+1, rec.Code, rec.Body.String())
		}
	}
	if rec := h.login(t, "admin@example.com", "correct-horse", "198.51.100.7"); rec.Code != http.StatusTooManyRequests {
		t.Fatalf("want 429 from that source, got %d", rec.Code)
	}
	if rec := h.login(t, "admin@example.com", "correct-horse", "198.51.100.8"); rec.Code != http.StatusOK {
		t.Errorf("another source signs in: %d %s", rec.Code, rec.Body.String())
	}
}

// Decision 238: an unknown address costs as much as a wrong password. The
// message was already the same for both; the time was not -- an unknown
// address never reached bcrypt, so it answered in microseconds and a stopwatch
// told which addresses had accounts. The ratio is wide (microseconds against
// tens of milliseconds), so half is a safe line.
func TestLoginTakesAsLongForAnUnknownAddress(t *testing.T) {
	h := newHarness(t)
	timed := func(email string) time.Duration {
		start := time.Now()
		for i := 0; i < 3; i++ {
			h.login(t, email, "wrong-guess", "203.0.113."+string(rune('1'+i)))
		}
		return time.Since(start)
	}
	known, unknown := timed("admin@example.com"), timed("nobody@example.com")
	if unknown < known/2 {
		t.Errorf("unknown address answered in %v, a known one in %v", unknown, known)
	}
}

// The source is not whatever the client says it is. gin trusted every proxy,
// so a client connecting directly could name a new X-Forwarded-For on each
// attempt and never fill a source window. Forwarding headers are believed
// only from loopback and private addresses, where a reverse proxy sits.
func TestLoginSourceCannotBeSpoofedFromOutside(t *testing.T) {
	h := newHarness(t)
	n := 0
	attempt := func(forwardedFor string) int {
		n++ // a new address each time, so only the source can fill up
		req := httptest.NewRequest(http.MethodPost, "/api/auth/login",
			strings.NewReader(`{"email":"nobody`+strconv.Itoa(n)+`@example.com","password":"guess"}`))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Forwarded-For", forwardedFor)
		req.RemoteAddr = "203.0.113.9:40000"
		rec := httptest.NewRecorder()
		h.router.ServeHTTP(rec, req)
		return rec.Code
	}
	for i := 0; i < 50; i++ {
		attempt("10.0.0." + strconv.Itoa(i))
	}
	if code := attempt("10.0.1.1"); code != http.StatusTooManyRequests {
		t.Errorf("a direct client inventing forwarding headers should still fill its window, got %d", code)
	}
}
