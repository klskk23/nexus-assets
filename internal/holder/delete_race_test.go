package holder

import (
	"context"
	"database/sql"
	"errors"
	"runtime"
	"testing"

	"github.com/klskk23/nexus-assets/internal/model"
)

// Decision 242: the check that a holder is unused and the delete are one
// transaction. They used to be two -- count on the read pool, delete in a
// write -- so a transfer committed in between left a device on a holder that
// no longer existed.
//
// Deterministic, without sleeping: the test holds the only write connection
// while it moves a device onto the warehouse, waits until the delete is
// queued for that connection, and only then commits.
func TestDeleteSeesAMoveCommittedWhileItWaited(t *testing.T) {
	hs, db, ctx := newFixture(t)
	warehouse, err := hs.Create(ctx, CreateInput{Type: model.EntityLocation, Name: "上海仓库"})
	if err != nil {
		t.Fatal(err)
	}

	moving := make(chan struct{})
	commit := make(chan struct{})
	moved := make(chan error, 1)
	go func() {
		moved <- db.Write(ctx, func(ctx context.Context, tx *sql.Tx) error {
			if _, err := tx.ExecContext(ctx, `INSERT INTO assets (id, category_id, status, owner_id, holder_type, holder_id, attrs, created_at, updated_at)
				VALUES ('late', 'cat', 'in_stock', 'u1', 'entity', ?, '{}', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`, warehouse.ID); err != nil {
				return err
			}
			close(moving)
			<-commit
			return nil
		})
	}()
	<-moving

	waitsBefore := db.WriteDBForTest().Stats().WaitCount
	deleted := make(chan error, 1)
	go func() {
		_, err := hs.Delete(ctx, warehouse.ID)
		deleted <- err
	}()
	// The delete is now either queued on the write connection or past its
	// checks and queued there; either way, wait until it is queued.
	for db.WriteDBForTest().Stats().WaitCount == waitsBefore {
		runtime.Gosched()
	}
	close(commit)
	if err := <-moved; err != nil {
		t.Fatal(err)
	}

	if err := <-deleted; !errors.Is(err, ErrReferenced) {
		t.Fatalf("the delete must see the device that arrived while it waited, got %v", err)
	}
	if _, err := hs.Get(ctx, warehouse.ID); err != nil {
		t.Errorf("the warehouse should still exist: %v", err)
	}
}
