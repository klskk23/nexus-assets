package store

import (
	"context"
	"fmt"

	"github.com/klskk23/nexus-assets/internal/i18n"
	"github.com/klskk23/nexus-assets/internal/model"
)

// CheckHolder refuses a holder that is not there (decision 242).
//
// assets.holder_id has no foreign key, and cannot have one: it names a row of
// holder_entities or of users depending on holder_type. So the rule lives
// here, and every write path that sets a holder -- create, transfer, transfer
// edit -- calls it inside its own write transaction, where a holder deleted a
// moment ago is already gone.
func CheckHolder(ctx context.Context, q Queryer, h model.Holder) error {
	var table string
	switch h.Type {
	case model.HolderTypeEntity:
		table = "holder_entities"
	case model.HolderTypeUser:
		table = "users"
	default:
		return i18n.Wrap(model.ErrUnknownHolder, i18n.KeyHolderUnknown)
	}
	rows, err := q.QueryContext(ctx, `SELECT 1 FROM `+table+` WHERE id = ?`, h.ID)
	if err != nil {
		return fmt.Errorf("look up holder %s: %w", h.ID, err)
	}
	defer rows.Close()
	found := rows.Next()
	if err := rows.Err(); err != nil {
		return err
	}
	if !found {
		return i18n.Wrap(model.ErrUnknownHolder, i18n.KeyHolderUnknown)
	}
	return nil
}
