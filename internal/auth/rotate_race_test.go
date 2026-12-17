package auth

import (
	"context"
	"database/sql"
	"errors"
	"runtime"
	"testing"
	"time"

	"github.com/klskk23/nexus-assets/internal/authz"
)

// Decision 237: a refresh token is spent once, however close together two
// presentations arrive. Rotate read the token's row outside any transaction,
// so two requests that both read before either wrote each got a valid
// successor -- the thief and the owner both kept going, and replay detection
// only worked when the requests happened to be sequential.
//
// Deterministic, without sleeping: the test holds the only write connection
// until both rotations are queued behind it.
func TestRefreshTokenIsSpentOnceEvenConcurrently(t *testing.T) {
	users, db, ctx := newUserStore(t)
	u := newUser(t, users, ctx, "owner@example.com", authz.UserRoleID)
	sessions := NewSessions(db, time.Hour)
	token, _, err := sessions.Issue(ctx, u.ID)
	if err != nil {
		t.Fatal(err)
	}

	hold := make(chan struct{})
	held := make(chan struct{})
	go func() {
		_ = db.Write(ctx, func(ctx context.Context, tx *sql.Tx) error {
			close(held)
			<-hold
			return nil
		})
	}()
	<-held

	waits := db.WriteDBForTest().Stats().WaitCount
	type result struct {
		token string
		err   error
	}
	results := make(chan result, 2)
	for i := 0; i < 2; i++ {
		go func() {
			next, _, err := sessions.Rotate(ctx, token)
			results <- result{next, err}
		}()
	}
	for db.WriteDBForTest().Stats().WaitCount < waits+2 {
		runtime.Gosched()
	}
	close(hold)

	var succeeded []string
	for i := 0; i < 2; i++ {
		r := <-results
		switch {
		case r.err == nil:
			succeeded = append(succeeded, r.token)
		case !errors.Is(r.err, ErrRefreshRejected):
			t.Fatalf("unexpected error: %v", r.err)
		}
	}
	if len(succeeded) != 1 {
		t.Fatalf("one presentation may succeed, %d did", len(succeeded))
	}
	// The second presentation is a replay, so the whole family goes -- the
	// successor the first one got included.
	if _, _, err := sessions.Rotate(ctx, succeeded[0]); !errors.Is(err, ErrRefreshRejected) {
		t.Errorf("the family should be revoked after the replay, got %v", err)
	}
}
