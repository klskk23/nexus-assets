package auth

import (
	"strings"
	"sync"
	"time"
)

// LoginLimiter slows password guessing (decision 238).
//
// Two counters, because there are two attacks: many guesses at one address,
// and one source trying many addresses. A window that is full refuses every
// attempt until it ends -- the right password included, or the limit would
// only cost an attacker the guesses after the right one.
//
// It lives in memory. The deployment is one process; a restart clearing the
// counts is an acceptable price for needing nothing else to run.
type LoginLimiter struct {
	mu        sync.Mutex
	now       func() time.Time
	window    time.Duration
	perEmail  int
	perSource int
	hits      map[string]*loginWindow
}

type loginWindow struct {
	start time.Time
	n     int
}

// NewLoginLimiter allows ten failures per address and fifty per source in
// fifteen minutes.
func NewLoginLimiter() *LoginLimiter {
	return &LoginLimiter{now: time.Now, window: 15 * time.Minute, perEmail: 10, perSource: 50,
		hits: map[string]*loginWindow{}}
}

func emailKey(email string) string { return "email:" + strings.ToLower(strings.TrimSpace(email)) }
func sourceKey(ip string) string   { return "ip:" + ip }

// Allow reports whether an attempt may proceed, and if not, how long until it
// may.
func (l *LoginLimiter) Allow(email, source string) (bool, time.Duration) {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	var wait time.Duration
	for key, limit := range map[string]int{emailKey(email): l.perEmail, sourceKey(source): l.perSource} {
		w := l.current(key, now)
		if w != nil && w.n >= limit {
			if left := w.start.Add(l.window).Sub(now); left > wait {
				wait = left
			}
		}
	}
	return wait == 0, wait
}

// Fail counts a failed attempt against both.
func (l *LoginLimiter) Fail(email, source string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	for _, key := range []string{emailKey(email), sourceKey(source)} {
		w := l.current(key, now)
		if w == nil {
			w = &loginWindow{start: now}
			l.hits[key] = w
		}
		w.n++
	}
	if len(l.hits) > 10000 {
		l.prune(now)
	}
}

// Succeed clears the address's count: its owner is in. The source's count
// stays -- one success does not vouch for the other addresses it tried.
func (l *LoginLimiter) Succeed(email string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.hits, emailKey(email))
}

// current is the live window for a key, or nil.
func (l *LoginLimiter) current(key string, now time.Time) *loginWindow {
	w := l.hits[key]
	if w == nil || !now.Before(w.start.Add(l.window)) {
		delete(l.hits, key)
		return nil
	}
	return w
}

func (l *LoginLimiter) prune(now time.Time) {
	for key := range l.hits {
		l.current(key, now)
	}
}

// decoyHash is a bcrypt hash, at the default cost, of a password no account
// has. Fixed rather than generated at start-up so there is nothing to fail.
const decoyHash = "$2a$10$nI8Zr1xbx1Fe4nxs6aqV2O9EqSH0zohqijFWpOmeC3pCzjveRx6JC"

// SpendPasswordCheck does the work of checking a password against nothing, so
// that an address with no local account takes as long to refuse as a wrong
// password does (decision 238). The refusal's words were already the same;
// its timing was not. It never matches.
func SpendPasswordCheck(plain string) bool {
	return CheckPassword(decoyHash, plain)
}
