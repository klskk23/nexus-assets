package store

import (
	"context"
	"path/filepath"
	"testing"

	"github.com/pressly/goose/v3"

	"github.com/klskk23/nexus-assets/migrations"
)

// Migration 025 (decision 243): index rows a save wrote in exponent form are
// rewritten in decimal, history included -- an archived number is still an
// identity claim somebody may search for. Text that merely looks like a
// number in exponent form ("1e+5" typed into a text field) is not a float
// fmt produced, but it reads the same; only integral values are rewritten,
// which is what every float64 fmt put in exponent form was.
func TestMigrate025RewritesExponentFormNumbers(t *testing.T) {
	ctx := context.Background()
	s, err := Open(filepath.Join(t.TempDir(), "m025.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = s.Close() }()
	if err := goose.SetDialect("sqlite3"); err != nil {
		t.Fatal(err)
	}
	goose.SetBaseFS(migrations.FS)
	if err := goose.UpToContext(ctx, s.write, ".", 24); err != nil {
		t.Fatalf("migrate to 024: %v", err)
	}
	const ts = "2026-01-01T00:00:00Z"
	for _, q := range []string{
		`INSERT INTO users (id, email, name, auth_type, created_at, updated_at) VALUES ('u', 'u@example.com', 'U', 'local', '` + ts + `', '` + ts + `')`,
		`INSERT INTO categories (id, code, name, path, created_at, updated_at) VALUES ('c', 'C', 'C', '/c/', '` + ts + `', '` + ts + `')`,
		`INSERT INTO assets (id, category_id, status, owner_id, holder_type, holder_id, attrs, created_at, updated_at)
		 VALUES ('a', 'c', 'in_stock', 'u', 'user', 'u', '{"po":4500012345,"asset_no":20261217001}', '` + ts + `', '` + ts + `')`,
		`INSERT INTO asset_search_values (asset_id, field_key, value) VALUES ('a', 'po', '4.500012345e+09')`,
		`INSERT INTO asset_search_values (asset_id, field_key, value) VALUES ('a', 'note', 'rack 1.5e+3 left')`,
		`INSERT INTO asset_search_values (asset_id, field_key, value) VALUES ('a', 'delta', '-4.500012345e+09')`,
		`INSERT INTO asset_unique_values (asset_id, field_key, value, scope_id, created_at)
		 VALUES ('a', 'asset_no', '2.0261217001e+10', 'c', '` + ts + `')`,
		`INSERT INTO asset_unique_values (asset_id, field_key, value, scope_id, created_at, archived_at)
		 VALUES ('a', 'asset_no', '2.0261217e+10', 'c', '` + ts + `', '` + ts + `')`,
		`INSERT INTO asset_unique_values (asset_id, field_key, value, scope_id, created_at, archived_at)
		 VALUES ('a', 'ratio', '1.25e+00', 'c', '` + ts + `', '` + ts + `')`,
	} {
		if _, err := s.write.ExecContext(ctx, q); err != nil {
			t.Fatalf("seed: %v\n%s", err, q)
		}
	}
	if err := s.Migrate(ctx); err != nil {
		t.Fatalf("migrate to latest: %v", err)
	}
	for _, c := range []struct{ query, want string }{
		{`SELECT value FROM asset_search_values WHERE field_key = 'po'`, "4500012345"},
		{`SELECT value FROM asset_search_values WHERE field_key = 'note'`, "rack 1.5e+3 left"},
		{`SELECT value FROM asset_search_values WHERE field_key = 'delta'`, "-4500012345"},
		{`SELECT value FROM asset_unique_values WHERE field_key = 'asset_no' AND archived_at IS NULL`, "20261217001"},
		{`SELECT value FROM asset_unique_values WHERE field_key = 'asset_no' AND archived_at IS NOT NULL`, "20261217000"},
		{`SELECT value FROM asset_unique_values WHERE field_key = 'ratio'`, "1.25e+00"},
	} {
		var got string
		if err := s.read.QueryRowContext(ctx, c.query).Scan(&got); err != nil {
			t.Fatal(err)
		}
		if got != c.want {
			t.Errorf("%s\n  = %q, want %q", c.query, got, c.want)
		}
	}
}

// latestMigration is the newest migration's version. Tests that upgrade
// through Migrate() assert it; tests of an older migration's Down step back
// to it first with stepDownTo024.
const latestMigration = 25

// stepDownTo024 undoes every migration after 024, so the next Down is 024's.
func stepDownTo024(t *testing.T, ctx context.Context, s *Store) {
	t.Helper()
	for v := latestMigration; v > 24; v-- {
		if err := s.MigrateDown(ctx); err != nil {
			t.Fatalf("step down %03d: %v", v, err)
		}
	}
}
