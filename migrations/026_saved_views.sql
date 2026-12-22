-- Saved views on the asset list (033 decision 258).
--
-- A view is a name and the list's filters, the part of the list's address
-- after the "?". It belongs to the account, not to the browser: the
-- developer's answer to Q-B was that warehouse staff move between machines,
-- and a view that stayed behind on one of them would be a view nobody trusts.
--
-- The filters are kept as the address text rather than as columns. The list
-- page already reads and writes exactly that text (decision 255), so a view
-- is restored by putting it back in the address. Columns would be a second
-- spelling of the same filters, one more place a new filter has to be added
-- and one more place it could be forgotten.
--
-- Nobody else can read these. They are not audited: a view changes what one
-- person sees first, never what is in the ledger.

-- +goose Up
-- +goose StatementBegin
CREATE TABLE saved_views (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  -- url-encoded, without page or page size: a view is what to show, not where
  -- someone had scrolled to.
  query      TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
-- +goose StatementEnd
-- +goose StatementBegin
-- Two views with one name are two buttons nobody can tell apart.
CREATE UNIQUE INDEX ux_saved_views_user_name ON saved_views(user_id, name);
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DROP TABLE IF EXISTS saved_views;
-- +goose StatementEnd
