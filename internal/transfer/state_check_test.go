package transfer

import (
	"errors"
	"testing"

	"github.com/klskk23/nexus-assets/internal/model"
)

// Decision 242: a transfer lands somewhere real. holder_id has no foreign key
// -- it names an entity or an account, and one key cannot cover both tables --
// so the rule is enforced here or nowhere.
func TestTransferRefusesAHolderThatDoesNotExist(t *testing.T) {
	f := newFixture(t)
	id := f.newAsset(t, 1)[0]
	for name, h := range map[string]model.Holder{
		"made-up type":    {Type: "banana", ID: f.warehouseID},
		"missing entity":  {Type: model.HolderTypeEntity, ID: "does-not-exist"},
		"missing account": {Type: model.HolderTypeUser, ID: "does-not-exist"},
	} {
		_, err := f.svc.Apply(f.ctx, Request{AssetIDs: []string{id}, ToHolder: &h, ActorID: f.userID})
		if !errors.Is(err, model.ErrUnknownHolder) {
			t.Errorf("%s: want ErrUnknownHolder, got %v", name, err)
		}
	}
	if got := f.snapshot(t, id).Holder.ID; got != f.warehouseID {
		t.Errorf("a refused transfer must not move the device, it is at %s", got)
	}
}

func TestTransferEditRefusesAHolderThatDoesNotExist(t *testing.T) {
	f := newFixture(t)
	id := f.newAsset(t, 1)[0]
	res, err := f.svc.Apply(f.ctx, Request{
		AssetIDs: []string{id}, ToStatus: status(model.StatusInUse),
		ToHolder: &model.Holder{Type: model.HolderTypeUser, ID: f.otherID}, ActorID: f.userID,
	})
	if err != nil {
		t.Fatal(err)
	}
	_, err = f.svc.Edit(f.ctx, res.Transfers[0].ID, EditRequest{
		ToHolder: &model.Holder{Type: model.HolderTypeEntity, ID: "does-not-exist"}, EditorID: f.userID,
	})
	if !errors.Is(err, model.ErrUnknownHolder) {
		t.Fatalf("want ErrUnknownHolder, got %v", err)
	}
}
