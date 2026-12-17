package importer

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/csv"
	"errors"
	"io"
	"strings"

	"github.com/klskk23/nexus-assets/internal/asset"
	"github.com/klskk23/nexus-assets/internal/i18n"
	"github.com/klskk23/nexus-assets/internal/model"
	"github.com/klskk23/nexus-assets/internal/schema"
)

// bom is the UTF-8 byte order mark Excel expects on a CSV.
const bom = "\ufeff"

// ErrPreviewRollback is the sentinel used to abandon the dry-run transaction.
// It never reaches the caller.
var errPreviewRollback = errors.New("import preview: rolling back")

// RowResult is one line's verdict.
type RowResult struct {
	// Line is the spreadsheet row number the person sees, counting the two
	// header rows.
	Line   int    `json:"line"`
	Status string `json:"status"` // ok | error
	// Display is how the created asset will be referred to: the category's
	// display key, or the short UUID when the category has not nominated one.
	Display string            `json:"display,omitempty"`
	Fields  map[string]string `json:"fields,omitempty"`
}

// Report is the outcome of checking a whole file.
type Report struct {
	Total int         `json:"total"`
	OK    int         `json:"ok"`
	Rows  []RowResult `json:"rows"`
}

// Failed reports whether any row would be rejected.
func (r Report) Failed() bool { return r.OK != r.Total }

type parsedRow struct {
	line  int
	byKey map[string]string
}

// parse reads the two-row header and the data below it.
func parse(r io.Reader) ([]parsedRow, error) {
	cr := csv.NewReader(bytes.NewReader(stripBOM(r)))
	cr.FieldsPerRecord = -1

	records, err := cr.ReadAll()
	if err != nil {
		return nil, i18n.M(i18n.KeyImportParseFailed, err)
	}
	if len(records) < 2 {
		return nil, i18n.M(i18n.KeyImportNeedsHeaders)
	}

	// The second row carries the keys; the first is for the human filling it in.
	keys := make([]string, len(records[1]))
	for i, k := range records[1] {
		keys[i] = strings.TrimSpace(strings.TrimPrefix(k, bom))
	}

	var out []parsedRow
	for i, rec := range records[2:] {
		if isBlank(rec) {
			continue
		}
		byKey := make(map[string]string, len(keys))
		for j, k := range keys {
			if k == "" || j >= len(rec) {
				continue
			}
			byKey[k] = undefuse(strings.TrimSpace(rec[j]))
		}
		out = append(out, parsedRow{line: i + 3, byKey: byKey})
	}
	return out, nil
}

func isBlank(rec []string) bool {
	for _, v := range rec {
		if strings.TrimSpace(v) != "" {
			return false
		}
	}
	return true
}

func stripBOM(r io.Reader) []byte {
	b, err := io.ReadAll(r)
	if err != nil {
		return nil
	}
	return bytes.TrimPrefix(b, []byte(bom))
}

// Preview checks every row and writes nothing.
//
// The whole file runs through the real save pipeline inside one transaction
// that is always rolled back. That is what makes the check honest: a row is
// judged by exactly the rules that will apply on commit, and because earlier
// rows are inserted in the same transaction, a MAC repeated twice inside the
// file is caught just like a collision with an existing asset. Checking rows in
// isolation would let that pair through and fail at commit instead.
func (s *Service) Preview(ctx context.Context, lang i18n.Lang, categoryID, actorID string, file io.Reader) (Report, error) {
	rows, err := parse(file)
	if err != nil {
		return Report{}, err
	}
	return s.check(ctx, lang, categoryID, actorID, rows, nil)
}

// check runs the rows through the pipeline. With batchID nil it rolls back;
// with a batch id it commits.
func (s *Service) check(ctx context.Context, lang i18n.Lang, categoryID, actorID string,
	rows []parsedRow, batchID *string) (Report, error) {

	report := Report{Total: len(rows), Rows: make([]RowResult, 0, len(rows))}
	if len(rows) == 0 {
		return report, i18n.M(i18n.KeyImportNoRows)
	}

	snapshot, err := s.schema.Snapshot(ctx)
	if err != nil {
		return report, err
	}
	look, err := s.buildLookups(ctx, snapshot, categoryID)
	if err != nil {
		return report, err
	}
	prepared := make([]preparedRow, len(rows))
	for i, row := range rows {
		prepared[i] = s.prepareRow(ctx, snapshot, lang, categoryID, actorID, look, row, batchID)
	}

	commit := batchID != nil
	err = s.db.Write(ctx, func(ctx context.Context, tx *sql.Tx) error {
		writer, err := s.assets.BeginPersistence(ctx, tx)
		if err != nil {
			return err
		}
		// Preflight the entire batch before the first asset write. A stale row
		// is a batch error, not an ordinary validation message to collect.
		for _, row := range prepared {
			if row.prep != nil {
				if err := writer.Check(*row.prep); err != nil {
					return err
				}
			}
		}
		for _, row := range prepared {
			res, err := persistRow(ctx, writer, lang, row)
			if err != nil {
				return err
			}
			if res.Status == "ok" {
				report.OK++
			}
			report.Rows = append(report.Rows, res)
		}

		if !commit || report.Failed() {
			// Either a dry run, or a real run with a bad row: nothing is kept.
			return errPreviewRollback
		}
		return nil
	})
	if err != nil && !errors.Is(err, errPreviewRollback) {
		return report, err
	}
	return report, nil
}

type preparedRow struct {
	result RowResult
	prep   *asset.Prepared
}

func (s *Service) prepareRow(ctx context.Context, snapshot *schema.SchemaSnapshot, lang i18n.Lang, categoryID, actorID string,
	look *lookups, row parsedRow, batchID *string) preparedRow {

	res := RowResult{Line: row.line, Status: "error", Fields: map[string]string{}}

	// The note column describes the device, so it lands on the device. It used
	// to go on the create event instead, where it could be read once in the
	// timeline and never again -- and a stocktake sheet's "备注" column is
	// about the thing, not about the act of recording it.
	note := row.byKey[ColNote]
	in := asset.SaveInput{
		CategoryID: categoryID,
		Status:     model.StatusInStock,
		OwnerID:    actorID,
		ActorID:    actorID,
		AssetNote:  &note,
		BatchID:    batchID,
		Attrs:      map[string]any{},
	}

	if name := row.byKey[ColModel]; name != "" {
		id, err := look.resolveModel(name, row.byKey[ColVendor])
		if err != nil {
			res.Fields[ColModel] = i18n.Text(err, lang)
		} else if id != "" {
			in.ModelID = &id
		}
	}

	// Any holder will do. This used to insist on a location, which was the
	// same rule the status column carried and is gone with it -- an import
	// that refused what the transfer dialog allows was one behaviour in two
	// places, disagreeing.
	entity, err := look.resolveHolder(row.byKey[ColHolder])
	if err != nil {
		res.Fields[ColHolder] = i18n.Text(err, lang)
	} else {
		in.Holder = model.Holder{Type: model.HolderTypeEntity, ID: entity.ID}
	}

	if err := readAttrs(snapshot, lang, look, row, &in, &res); err != nil {
		collect(&res, err, lang)
	}

	if len(res.Fields) > 0 {
		return preparedRow{result: res}
	}

	prep, err := s.assets.PrepareWithSnapshot(ctx, snapshot, in)
	if err != nil {
		collect(&res, err, lang)
		return preparedRow{result: res}
	}
	return preparedRow{result: res, prep: &prep}
}

func persistRow(ctx context.Context, writer *asset.Persistence, lang i18n.Lang, row preparedRow) (RowResult, error) {
	res := row.result
	if row.prep == nil {
		return res, nil
	}
	created, err := writer.Persist(ctx, *row.prep)
	if errors.Is(err, asset.ErrSchemaStale) {
		return res, err
	}
	if err != nil {
		collect(&res, err, lang)
		return res, nil
	}
	res.Status = "ok"
	res.Display = created.DisplayName
	res.Fields = nil
	return res, nil
}

// collect turns a pipeline error into per-field messages, keeping the row's
// verdict actionable rather than a bare failure.
//
// Rendered here rather than at the edge: a preview report is built for one
// request and shown to one reader, so the language is known and the result is
// a plain string the table can print.
func collect(res *RowResult, err error, lang i18n.Lang) {
	var fe asset.FieldErrors
	if errors.As(err, &fe) {
		for k, v := range fe.In(lang) {
			res.Fields[k] = v
		}
		return
	}
	res.Fields["_row"] = i18n.Text(err, lang)
}

// readAttrs accepts only fields effective for this row's category and model.
// A mixed-model template can keep inapplicable columns empty, but a nonempty
// value must never be silently discarded, including an archived parent field.
func readAttrs(snapshot *schema.SchemaSnapshot, lang i18n.Lang, look *lookups, row parsedRow, in *asset.SaveInput, res *RowResult) error {
	modelID := ""
	if in.ModelID != nil {
		modelID = *in.ModelID
	}
	fields, err := snapshot.FieldsForAsset(look.categoryPath, modelID)
	if err != nil {
		return err
	}
	effective := make(map[string]bool, len(fields))
	for _, f := range schema.ActiveFields(fields) {
		effective[f.Key] = true
	}
	for key, raw := range row.byKey {
		if key == ColModel || key == ColVendor || key == ColHolder || key == ColNote || raw == "" {
			continue
		}
		if !effective[key] {
			if f, known := look.fieldByKey[key]; known {
				res.Fields[key] = i18n.M(i18n.KeyFieldNotForModel, f.Label).In(lang)
			} else {
				res.Fields[key] = i18n.M(i18n.KeyDepUnbound, key).In(lang)
			}
			continue
		}
		in.Attrs[key] = raw
	}
	return nil
}
