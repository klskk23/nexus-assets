package model

import (
	"encoding/json"
	"fmt"
	"strconv"
)

// ValueText is the one way a stored attribute value is written out as text:
// into the unique and search indexes, into a CSV cell, onto a label.
//
// attrs is JSON, so a number arrives as a float64, and fmt writes a float64
// of a million or more in exponent form -- 4500012345 became
// "4.500012345e+09", which nobody can search for and which json_extract (the
// other writer of the search index) spells "4500012345" (decision 243).
// strconv's shortest decimal form is what json_extract gives back for the
// same JSON number, so the two writers agree.
func ValueText(v any) string {
	switch n := v.(type) {
	case nil:
		return ""
	case float64:
		return strconv.FormatFloat(n, 'f', -1, 64)
	case float32:
		return strconv.FormatFloat(float64(n), 'f', -1, 32)
	case json.Number:
		return n.String()
	}
	return fmt.Sprint(v)
}
