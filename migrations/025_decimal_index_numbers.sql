-- 032 decision 243: numbers in the unique and search indexes are decimal.
--
-- The save pipeline wrote index values with fmt's %v, which puts a float64 of
-- a million or more in exponent form: a purchase order of 4500012345 was
-- indexed as '4.500012345e+09' and could not be searched for, while the
-- reindex path (json_extract) spelled the same value '4500012345'.
--
-- Every value fmt wrote that way is an integral float64, so the rewrite is
-- limited to those: the value must look like a number in exponent form and
-- survive REAL -> INTEGER unchanged. That includes archived history, which no
-- attrs can be re-read for but which is still an identity claim somebody may
-- search by. Non-integral values (which %v only puts in exponent form below
-- 1e-4) and text that merely reads like one are left as they are.
--
-- Down is a no-op: the decimal form is what this and later versions write,
-- and turning it back into exponent form would only re-break the search.

-- +goose Up
-- +goose StatementBegin
UPDATE asset_search_values
   SET value = CAST(CAST(CAST(value AS REAL) AS INTEGER) AS TEXT)
 WHERE ltrim(value, '-') GLOB '[0-9]*[eE][+]*[0-9]'
   AND value NOT GLOB '*[^0-9.eE+-]*'
   AND CAST(value AS REAL) = CAST(CAST(value AS REAL) AS INTEGER);
-- +goose StatementEnd
-- +goose StatementBegin
UPDATE asset_unique_values
   SET value = CAST(CAST(CAST(value AS REAL) AS INTEGER) AS TEXT)
 WHERE ltrim(value, '-') GLOB '[0-9]*[eE][+]*[0-9]'
   AND value NOT GLOB '*[^0-9.eE+-]*'
   AND CAST(value AS REAL) = CAST(CAST(value AS REAL) AS INTEGER);
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
SELECT 1;
-- +goose StatementEnd
