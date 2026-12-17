package main

import (
	"context"
	"testing"

	"github.com/klskk23/nexus-assets/internal/asset"
	"github.com/klskk23/nexus-assets/internal/model"
)

// Decision 249: verify reports a device whose status or holder does not
// exist. Neither column has a foreign key, and a row written before 242 (or by
// hand) can hold either; the transfer-chain checks agree with themselves
// about a holder that is not there.
func TestVerifyReportsAnUnknownStatusOrHolder(t *testing.T) {
	for name, corrupt := range map[string]string{
		"status":         `UPDATE assets SET status = 'bogus' WHERE id = ?`,
		"entity holder":  `UPDATE assets SET holder_id = 'gone' WHERE id = ?`,
		"account holder": `UPDATE assets SET holder_type = 'user', holder_id = 'gone' WHERE id = ?`,
		"holder type":    `UPDATE assets SET holder_type = 'banana' WHERE id = ?`,
	} {
		t.Run(name, func(t *testing.T) {
			a, user, holder := newApp(t)
			ctx := context.Background()
			cat, _, _ := verifyIDs(t, a)
			saved, err := a.assets.Save(ctx, asset.SaveInput{CategoryID: cat, Status: model.StatusInStock, OwnerID: user,
				Holder: model.Holder{Type: model.HolderTypeEntity, ID: holder}, ActorID: user,
				Attrs: map[string]any{"mac": "00:11:22:33:44:55"}})
			if err != nil {
				t.Fatal(err)
			}
			if err := runVerify(ctx, a); err != nil {
				t.Fatalf("clean database: %v", err)
			}
			// The last event's to_* is moved with the row, so the history
			// checks still agree and only the new check can catch it.
			verifyExec(t, a, corrupt, saved.ID)
			verifyExec(t, a, `UPDATE asset_transfers SET to_status = (SELECT status FROM assets WHERE id = asset_id),
				to_holder_type = (SELECT holder_type FROM assets WHERE id = asset_id),
				to_holder_id = (SELECT holder_id FROM assets WHERE id = asset_id) WHERE asset_id = ?`, saved.ID)
			if err := runVerify(ctx, a); err == nil {
				t.Fatal("verify should report it")
			}
		})
	}
}
