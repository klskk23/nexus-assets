// Package views keeps the asset list's saved views (033 decision 258).
//
// A view is a name and the list's filters, stored as the list's own query
// string. Each one belongs to one account and is reachable only through that
// account: every statement here carries the owner's id, so a view id that
// belongs to somebody else reads exactly like one that does not exist.
package views

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/klskk23/nexus-assets/internal/i18n"
	"github.com/klskk23/nexus-assets/internal/store"
)

// Limits. Generous for a person, small enough that a script looping on POST
// cannot grow the table without bound.
const (
	MaxName     = 40
	MaxQuery    = 2000
	MaxPerOwner = 50
)

var (
	// ErrNotFound covers a view that does not exist and one that is someone
	// else's. Telling the two apart would tell a caller which ids are real.
	ErrNotFound = errors.New("view not found")
	ErrInvalid  = errors.New("view invalid")
	ErrTaken    = errors.New("view name taken")
	ErrTooMany  = errors.New("too many views")
)

// View is one saved view as its owner sees it.
type View struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	Query     string    `json:"query"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

// Store reads and writes saved views.
type Store struct {
	db  *store.Store
	now func() time.Time
}

// New builds the store.
func New(db *store.Store) *Store { return &Store{db: db, now: time.Now} }

// FieldError is a refusal that belongs to one input, "name" or "query".
type FieldError struct {
	Field string
	Err   error
}

func (e *FieldError) Error() string { return e.Field + ": " + e.Err.Error() }
func (e *FieldError) Unwrap() error { return e.Err }

func invalid(field, key string, args ...any) error {
	return &FieldError{Field: field, Err: i18n.Wrap(ErrInvalid, key, args...)}
}

// NormaliseName trims a name and checks it.
func NormaliseName(name string) (string, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return "", invalid("name", i18n.KeyViewNameRequired)
	}
	if utf8.RuneCountInString(name) > MaxName {
		return "", invalid("name", i18n.KeyViewNameTooLong, MaxName)
	}
	return name, nil
}

// pagingKeys are part of the list's address but not of what it shows. A view
// that remembered page 3 would open on page 3 of a list that has since grown,
// which is a different set of devices. "new" opens the entry dialog once.
var pagingKeys = []string{"page", "limit", "new"}

// NormaliseQuery parses a query string, drops paging, and re-encodes it with
// sorted keys, so two views of the same filters are the same text.
//
// The keys are not checked against the list's filters. The page restores a
// view by putting it back into the address, and the list already ignores what
// it does not know; a whitelist here would be one more place a new filter has
// to be added, and forgetting it would make saving that filter fail.
func NormaliseQuery(raw string) (string, error) {
	values, err := url.ParseQuery(strings.TrimPrefix(strings.TrimSpace(raw), "?"))
	if err != nil {
		return "", invalid("query", i18n.KeyBadRequest)
	}
	for _, k := range pagingKeys {
		values.Del(k)
	}
	for k, v := range values {
		if k == "" || len(v) == 0 || (len(v) == 1 && v[0] == "") {
			values.Del(k)
		}
	}
	out := values.Encode()
	if out == "" {
		return "", invalid("query", i18n.KeyViewQueryEmpty)
	}
	if len(out) > MaxQuery {
		return "", invalid("query", i18n.KeyViewQueryTooLong, MaxQuery)
	}
	return out, nil
}

// List is the owner's views, oldest first: the order they were made in is
// the order someone remembers them in.
func (s *Store) List(ctx context.Context, owner string) ([]View, error) {
	rows, err := s.db.ReadDB().QueryContext(ctx,
		`SELECT id, name, query, created_at, updated_at FROM saved_views
		 WHERE user_id = ? ORDER BY created_at, id`, owner)
	if err != nil {
		return nil, fmt.Errorf("list views: %w", err)
	}
	defer func() { _ = rows.Close() }()
	out := []View{}
	for rows.Next() {
		v, err := scan(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

type scanner interface{ Scan(...any) error }

func scan(r scanner) (View, error) {
	var v View
	var created, updated string
	if err := r.Scan(&v.ID, &v.Name, &v.Query, &created, &updated); err != nil {
		return v, err
	}
	var err error
	if v.CreatedAt, err = store.ParseTime(created); err != nil {
		return v, err
	}
	if v.UpdatedAt, err = store.ParseTime(updated); err != nil {
		return v, err
	}
	return v, nil
}

// Create saves a new view. Name and query must already be normalised.
func (s *Store) Create(ctx context.Context, owner, name, query string) (View, error) {
	now := s.now().UTC()
	v := View{ID: store.NewID(), Name: name, Query: query, CreatedAt: now, UpdatedAt: now}
	err := s.db.Write(ctx, func(ctx context.Context, tx *sql.Tx) error {
		var n int
		if err := tx.QueryRowContext(ctx,
			`SELECT count(*) FROM saved_views WHERE user_id = ?`, owner).Scan(&n); err != nil {
			return err
		}
		if n >= MaxPerOwner {
			return i18n.Wrap(ErrTooMany, i18n.KeyViewTooMany, MaxPerOwner)
		}
		if err := nameFree(ctx, tx, owner, name, ""); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx,
			`INSERT INTO saved_views (id, user_id, name, query, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?)`,
			v.ID, owner, v.Name, v.Query, store.FormatTime(now), store.FormatTime(now))
		return err
	})
	return v, err
}

// nameFree refuses a name another of the owner's views already has. Checked
// in the write transaction rather than left to the unique index, so the
// refusal can name the field and the name instead of being a constraint error.
func nameFree(ctx context.Context, tx *sql.Tx, owner, name, except string) error {
	var n int
	if err := tx.QueryRowContext(ctx,
		`SELECT count(*) FROM saved_views WHERE user_id = ? AND name = ? AND id <> ?`,
		owner, name, except).Scan(&n); err != nil {
		return err
	}
	if n > 0 {
		return &FieldError{Field: "name", Err: i18n.Wrap(ErrTaken, i18n.KeyViewNameTaken, name)}
	}
	return nil
}

// Update renames a view, replaces its filters, or both. A nil argument leaves
// that half as it is. Both must already be normalised.
func (s *Store) Update(ctx context.Context, owner, id string, name, query *string) (View, error) {
	var out View
	err := s.db.Write(ctx, func(ctx context.Context, tx *sql.Tx) error {
		v, err := scan(tx.QueryRowContext(ctx,
			`SELECT id, name, query, created_at, updated_at FROM saved_views
			 WHERE id = ? AND user_id = ?`, id, owner))
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		if name != nil {
			if err := nameFree(ctx, tx, owner, *name, id); err != nil {
				return err
			}
			v.Name = *name
		}
		if query != nil {
			v.Query = *query
		}
		v.UpdatedAt = s.now().UTC()
		if _, err := tx.ExecContext(ctx,
			`UPDATE saved_views SET name = ?, query = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
			v.Name, v.Query, store.FormatTime(v.UpdatedAt), id, owner); err != nil {
			return err
		}
		out = v
		return nil
	})
	return out, err
}

// Delete removes one of the owner's views.
func (s *Store) Delete(ctx context.Context, owner, id string) error {
	return s.db.Write(ctx, func(ctx context.Context, tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx,
			`DELETE FROM saved_views WHERE id = ? AND user_id = ?`, id, owner)
		if err != nil {
			return err
		}
		n, err := res.RowsAffected()
		if err != nil {
			return err
		}
		if n == 0 {
			return ErrNotFound
		}
		return nil
	})
}
