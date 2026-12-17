package compute

import (
	"testing"
	"time"
)

// Decision 246: a call with the wrong number of arguments is refused when the
// rule is written. expr only found out at run time -- after the rule had
// passed Parse and been bound -- and from then on every save in that category
// failed with "index out of range".
func TestParseRefusesTheWrongNumberOfArguments(t *testing.T) {
	for _, src := range []string{
		`pad(attrs.mac)`,
		`attrs.mac | pad()`,
		`slice(attrs.mac, 1)`,
		`repeat("0")`,
	} {
		if _, err := Parse("sn", src); err == nil {
			t.Errorf("%s: should be refused when written", src)
		}
	}
	// An extra argument has always been ignored, and stored rules may lean on
	// that, so it still parses.
	for _, src := range []string{`attrs.mac | pad(16)`, `pad(attrs.mac, 16)`, `repeat("0", 3)`, `trim(attrs.mac, "-")`} {
		if _, err := Parse("sn", src); err != nil {
			t.Errorf("%s: %v", src, err)
		}
	}
}

// Decision 246: what pad and repeat produce is capped. Only administrators
// write rules, but one slip of pad(x, 1e9) allocated a gigabyte per save.
func TestPadAndRepeatCannotProduceUnboundedOutput(t *testing.T) {
	for _, src := range []string{`pad(attrs.mac, 1000000000)`, `repeat("0", 1000000000)`} {
		start := time.Now()
		if _, err := Eval("sn", src, ctx(map[string]any{"mac": "AB"})); err == nil {
			t.Errorf("%s: should be refused", src)
		}
		if d := time.Since(start); d > time.Second {
			t.Errorf("%s: took %v, the cap should refuse before allocating", src, d)
		}
	}
	if out, err := Eval("sn", `pad(attrs.mac, 8)`, ctx(map[string]any{"mac": "AB"})); err != nil || out != "000000AB" {
		t.Errorf("an ordinary pad still works: %q %v", out, err)
	}
}

// A number read into an expression is its decimal digits, not fmt's exponent
// form (decision 243): str(attrs.po) of 4500012345 was "4.500012345e+09".
func TestNumbersReachExpressionsInDecimal(t *testing.T) {
	out, err := Eval("sn", `"PO-" + str(attrs.po)`, ctx(map[string]any{"po": float64(4500012345)}))
	if err != nil || out != "PO-4500012345" {
		t.Errorf("got %q %v", out, err)
	}
}
