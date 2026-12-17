package auth

import (
	"testing"
	"time"
)

func TestLoginLimiterWindows(t *testing.T) {
	now := time.Date(2026, 12, 17, 9, 0, 0, 0, time.UTC)
	l := NewLoginLimiter()
	l.now = func() time.Time { return now }

	for i := 0; i < 10; i++ {
		if ok, _ := l.Allow("A@example.com", "1.1.1.1"); !ok {
			t.Fatalf("attempt %d refused early", i+1)
		}
		l.Fail("a@example.com", "1.1.1.1")
	}
	ok, wait := l.Allow(" a@EXAMPLE.com ", "2.2.2.2")
	if ok || wait != 15*time.Minute {
		t.Fatalf("the address is full for the rest of its window: %v %v", ok, wait)
	}

	now = now.Add(10 * time.Minute)
	if _, wait := l.Allow("a@example.com", "2.2.2.2"); wait != 5*time.Minute {
		t.Errorf("five minutes left, got %v", wait)
	}
	now = now.Add(5 * time.Minute)
	if ok, _ := l.Allow("a@example.com", "2.2.2.2"); !ok {
		t.Error("a new window opens when the old one ends")
	}

	l.Fail("b@example.com", "3.3.3.3")
	l.Succeed("b@example.com")
	if l.hits[emailKey("b@example.com")] != nil || l.hits[sourceKey("3.3.3.3")] == nil {
		t.Error("a success clears the address but not the source")
	}
}
