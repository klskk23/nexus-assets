package schema

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/klskk23/nexus-assets/internal/i18n"
	"github.com/klskk23/nexus-assets/internal/model"
	"github.com/klskk23/nexus-assets/internal/store"
)

// ErrFieldArchivedAmbiguous refuses to clear archived values that another
// field definition with the same key may own. attrs records a key, not the
// definition that wrote it, so when two definitions share the key nothing can
// tell whose a value is -- and guessing wrong deletes somebody else's data.
var ErrFieldArchivedAmbiguous = errors.New("archived values under this key may belong to another field")

// ArchivedValue is one archived value a field delete removes.
type ArchivedValue struct {
	AssetID string `json:"asset_id"`
	Name    string `json:"name"`
	Value   any    `json:"value"`
}

// FieldDeletePreview is what deleting a field would take with it (decision
// 241): the devices whose archived value goes, a few of them by name, and
// the authority to do it.
type FieldDeletePreview struct {
	FieldID              string          `json:"field_id"`
	Archived             int             `json:"archived"`
	Samples              []ArchivedValue `json:"samples"`
	RequiresConfirmation bool            `json:"requires_confirmation"`
	ConfirmationToken    string          `json:"confirmation_token,omitempty"`
}

// FieldDeleteResult is what a delete did, or what stood in its way.
type FieldDeleteResult struct {
	// Set when the delete was refused.
	Referrers []Referrer
	Blockers  []Blocker
	Total     int
	// Set when it went through: every archived value it removed, for the audit
	// entry. This is the only place those values survive.
	Purged []ArchivedValue
}

const sampleLimit = 5

type purgeRow struct {
	id      string
	version int
	value   any
	name    string
}

type fieldDeletePlan struct {
	field    model.FieldDefinition
	snapshot *SchemaSnapshot
	refs     []Referrer
	// Devices the field still applies to: the field is in use, unbind first.
	live      []Blocker
	liveTotal int
	// Archived values another definition with the same key may own.
	ambiguous      []Blocker
	ambiguousTotal int
	other          model.FieldDefinition
	// Archived values that can only be this field's.
	purge []purgeRow
}

// planFieldDelete classifies every device holding a value under the field's
// key, one by one, against the schema as it stands in q.
//
// Three outcomes per device (docs/rules/schema.md, decision 241): the field
// still applies to it (in use); another definition applies to it (not this
// field's value, skipped); neither does, so the value is archived -- this
// field's if no other definition shares the key, nobody can say whose if one
// does.
func planFieldDelete(ctx context.Context, q store.Querier, id string) (fieldDeletePlan, error) {
	var plan fieldDeletePlan
	snapshot, err := LoadSchemaSnapshot(ctx, q)
	if err != nil {
		return plan, err
	}
	f, ok := snapshot.fields[id]
	if !ok {
		return plan, ErrNotFound
	}
	plan.field, plan.snapshot = f, snapshot

	if plan.refs, err = snapshot.deleteReferrers(f); err != nil || len(plan.refs) > 0 {
		return plan, err
	}

	rows, err := q.QueryContext(ctx, `
		SELECT a.id, a.category_id, coalesce(a.model_id, ''), a.attrs, a.version, coalesce(c.display_key, '')
		  FROM assets a JOIN categories c ON c.id = a.category_id
		 WHERE coalesce(trim(json_extract(a.attrs, '$.' || ?)), '') <> ''
		 ORDER BY a.created_at, a.id`, f.Key)
	if err != nil {
		return plan, fmt.Errorf("load values of %q: %w", f.Key, err)
	}
	defer rows.Close()
	for rows.Next() {
		var v heldValue
		if err := rows.Scan(&v.assetID, &v.categoryID, &v.modelID, &v.raw, &v.version, &v.displayKey); err != nil {
			return plan, err
		}
		if err := plan.classify(v); err != nil {
			return plan, err
		}
	}
	return plan, rows.Err()
}

// deleteReferrers is the configuration that reads the field: expressions, and
// the display key of a category it reaches.
func (s *SchemaSnapshot) deleteReferrers(f model.FieldDefinition) ([]Referrer, error) {
	refs, err := s.referrersOf(f.ID, f.Key)
	if err != nil {
		return nil, err
	}
	reach, err := s.FieldReach(f.ID)
	if err != nil {
		return nil, err
	}
	for _, catID := range reach.CategoryIDs {
		c := s.categories[catID]
		if c.DisplayKey == f.Key {
			refs = append(refs, Referrer{Kind: "display_key", ID: c.ID, Label: c.Name})
		}
	}
	return refs, nil
}

// heldValue is one device holding a non-empty value under the field's key.
type heldValue struct {
	assetID, categoryID, modelID, raw, displayKey string
	version                                       int
}

// classify sorts one device into live, ambiguous or purgeable -- or leaves it
// out when another definition applies to it and the value is that one's.
func (p *fieldDeletePlan) classify(v heldValue) error {
	f := p.field
	owner, err := p.snapshot.keyOwner(f.Key, v.categoryID, v.modelID)
	if err != nil {
		return err
	}
	if owner != "" && owner != f.ID {
		return nil
	}
	attrs, err := store.UnmarshalJSONMap(v.raw)
	if err != nil {
		return err
	}
	name := model.AssetDisplayName(v.assetID, attrs, v.displayKey)
	latent, isLatent := p.snapshot.latentOwner(f, v.categoryID, v.modelID)
	switch {
	case owner == f.ID:
		p.liveTotal++
		if len(p.live) < blockerLimit {
			p.live = append(p.live, Blocker{AssetID: v.assetID, Name: name})
		}
	case isLatent:
		p.other = latent
		p.ambiguousTotal++
		if len(p.ambiguous) < blockerLimit {
			p.ambiguous = append(p.ambiguous, Blocker{AssetID: v.assetID, Name: name})
		}
	default:
		p.purge = append(p.purge, purgeRow{id: v.assetID, version: v.version, value: attrs[f.Key], name: name})
	}
	return nil
}

// latentOwner finds another definition with the same key that is bound where
// this device sits without applying to it: on its category or an ancestor
// (not selected down to it), on its model, or on its model's vendor. Such a
// definition is one selection or binding away from reading the archived
// value as its own -- the hazard 031 names -- so whose value it is cannot be
// told, and it is not removed.
//
// A same-key definition anywhere else -- a sibling category, another model --
// can never reach this device, so it does not make the value ambiguous.
// Sibling categories reusing a key like "rack" are ordinary, and treating them
// as ambiguous would leave most retired fields undeletable after all.
func (s *SchemaSnapshot) latentOwner(f model.FieldDefinition, categoryID, modelID string) (model.FieldDefinition, bool) {
	other := func(g model.FieldDefinition) bool { return g.ID != f.ID && g.Key == f.Key }
	if cat, ok := s.categories[categoryID]; ok {
		for _, id := range AncestorIDs(cat.Path) {
			for _, b := range s.bindings[id] {
				if other(b.Field) {
					return b.Field, true
				}
			}
		}
	}
	if m, ok := s.models[modelID]; ok {
		for _, b := range append(append([]ModelBinding(nil), s.modelBindings[m.ID]...), s.vendorBindings[m.VendorID]...) {
			if other(b.Field) {
				return b.Field, true
			}
		}
	}
	return model.FieldDefinition{}, false
}

// keyOwner is the id of the definition that applies to a device under this
// key, or "" when none does.
func (s *SchemaSnapshot) keyOwner(key, categoryID, modelID string) (string, error) {
	cat, err := s.Category(categoryID)
	if err != nil {
		return "", err
	}
	fields, err := s.FieldsForAsset(cat.Path, modelID)
	if err != nil {
		return "", err
	}
	for _, effective := range fields {
		if effective.Key == key {
			return effective.ID, nil
		}
	}
	return "", nil
}

// refusal turns a plan that cannot go ahead into the error that says why, in
// the order a person would have to deal with them.
func (p fieldDeletePlan) refusal() (FieldDeleteResult, error) {
	f := p.field
	switch {
	case len(p.refs) > 0:
		names := make([]any, 0, len(p.refs))
		for _, r := range p.refs {
			names = append(names, r.Message())
		}
		return FieldDeleteResult{Referrers: p.refs}, i18n.Wrap(ErrFieldReferenced, i18n.KeyFieldReferenced,
			i18n.Join(i18n.KeyListSeparator, names...), f.Label)
	case p.liveTotal > 0:
		return FieldDeleteResult{Blockers: p.live, Total: p.liveTotal}, i18n.Wrap(ErrFieldInUse,
			i18n.KeyFieldInUseByAssets, p.liveTotal, f.Label, truncated(len(p.live), p.liveTotal))
	case p.ambiguousTotal > 0:
		return FieldDeleteResult{Blockers: p.ambiguous, Total: p.ambiguousTotal}, i18n.Wrap(ErrFieldArchivedAmbiguous,
			i18n.KeyFieldArchivedAmbiguous, p.ambiguousTotal, f.Key, p.other.Label,
			truncated(len(p.ambiguous), p.ambiguousTotal))
	}
	return FieldDeleteResult{}, nil
}

func truncated(shown, total int) any {
	if shown < total {
		return i18n.M(i18n.KeyListTruncated, shown)
	}
	return ""
}

// sign binds a confirmation to exactly this delete: the definition, the
// schema it was planned against, and every value it removes with the version
// of the device holding it. A device edited after the preview, a new field
// taking the same key, or a binding added anywhere makes the token stale.
func (s *Store) signFieldDelete(p fieldDeletePlan) (string, error) {
	mac := hmac.New(sha256.New, s.confirmationKey[:])
	type row struct {
		ID      string
		Version int
		Value   any
	}
	rows := make([]row, 0, len(p.purge))
	for _, r := range p.purge {
		rows = append(rows, row{r.id, r.version, r.value})
	}
	payload := struct {
		Operation string
		Field     model.FieldDefinition
		Schema    confirmationSchema
		Purge     []row
	}{"delete-field", p.field, confirmationSnapshot(p.snapshot), rows}
	if err := json.NewEncoder(mac).Encode(payload); err != nil {
		return "", fmt.Errorf("encode field delete confirmation: %w", err)
	}
	return hex.EncodeToString(mac.Sum(nil)), nil
}

// PreviewFieldDelete answers what deleting a field would take with it,
// without taking it. Refusals are the same errors DeleteFieldConfirmed gives.
func (s *Store) PreviewFieldDelete(ctx context.Context, id string) (FieldDeletePreview, FieldDeleteResult, error) {
	var preview FieldDeletePreview
	var blocked FieldDeleteResult
	err := s.db.ReadTx(ctx, func(ctx context.Context, q store.Querier) error {
		plan, err := planFieldDelete(ctx, q, id)
		if err != nil {
			return err
		}
		if blocked, err = plan.refusal(); err != nil {
			return err
		}
		preview = FieldDeletePreview{FieldID: id, Archived: len(plan.purge), Samples: []ArchivedValue{}}
		for _, r := range plan.purge {
			if len(preview.Samples) == sampleLimit {
				break
			}
			preview.Samples = append(preview.Samples, ArchivedValue{AssetID: r.id, Name: r.name, Value: r.value})
		}
		if len(plan.purge) > 0 {
			preview.RequiresConfirmation = true
			preview.ConfirmationToken, err = s.signFieldDelete(plan)
		}
		return err
	})
	return preview, blocked, err
}

// DeleteField deletes a field that takes nothing with it. One that would
// clear archived values asks for confirmation instead.
func (s *Store) DeleteField(ctx context.Context, id string) ([]Referrer, []Blocker, int, error) {
	res, err := s.DeleteFieldConfirmed(ctx, id, "")
	return res.Referrers, res.Blockers, res.Total, err
}

// DeleteFieldConfirmed removes a field, and with it the archived values only
// it can own, once the preview of exactly that has been confirmed.
//
// Everything is replanned inside the write transaction, so the token is
// checked against the state being written, not the state that was shown.
func (s *Store) DeleteFieldConfirmed(ctx context.Context, id, token string) (FieldDeleteResult, error) {
	var out FieldDeleteResult
	err := s.db.Write(ctx, func(ctx context.Context, tx *sql.Tx) error {
		plan, err := planFieldDelete(ctx, tx, id)
		if err != nil {
			return err
		}
		if out, err = plan.refusal(); err != nil {
			return err
		}
		if len(plan.purge) > 0 {
			if err := s.checkFieldDeleteToken(plan, token); err != nil {
				return err
			}
			if err := purgeArchived(ctx, tx, plan); err != nil {
				return err
			}
			for _, r := range plan.purge {
				out.Purged = append(out.Purged, ArchivedValue{AssetID: r.id, Name: r.name, Value: r.value})
			}
		}
		return s.deleteFieldTx(ctx, tx, id, plan.field.Key)
	})
	if err != nil {
		out.Purged = nil
	}
	return out, err
}

func (s *Store) checkFieldDeleteToken(plan fieldDeletePlan, token string) error {
	if token == "" {
		return i18n.Wrap(ErrConfirmationRequired, i18n.KeyFieldDeleteNeedsConfirm, plan.field.Label, len(plan.purge))
	}
	expected, err := s.signFieldDelete(plan)
	if err != nil {
		return err
	}
	want, err := hex.DecodeString(expected)
	if err != nil {
		return err
	}
	got, err := hex.DecodeString(token)
	if err != nil || !hmac.Equal(want, got) {
		return i18n.Wrap(ErrImpactStale, i18n.KeySchemaImpactStale)
	}
	return nil
}

// purgeArchived removes the field's archived value from each device, as a
// change to that device: its version moves, so an edit form opened before
// the delete cannot write the value back. The device's unique and search
// rows for the key go too -- no other definition shares the key, or the plan
// would have refused.
func purgeArchived(ctx context.Context, tx *sql.Tx, plan fieldDeletePlan) error {
	now := store.FormatTime(time.Now())
	key := plan.field.Key
	for _, r := range plan.purge {
		res, err := tx.ExecContext(ctx, `UPDATE assets
			   SET attrs = json_remove(attrs, '$.' || ?), version = version + 1, updated_at = ?
			 WHERE id = ? AND version = ?`, key, now, r.id, r.version)
		if err != nil {
			return fmt.Errorf("clear archived %q on %s: %w", key, r.id, err)
		}
		n, err := res.RowsAffected()
		if err != nil {
			return err
		}
		if n != 1 {
			return i18n.Wrap(ErrImpactStale, i18n.KeySchemaImpactStale)
		}
		for _, table := range []string{"asset_unique_values", "asset_search_values"} {
			if _, err := tx.ExecContext(ctx,
				`DELETE FROM `+table+` WHERE asset_id = ? AND field_key = ?`, r.id, key); err != nil {
				return fmt.Errorf("clear %s of %q on %s: %w", table, key, r.id, err)
			}
		}
	}
	return nil
}
