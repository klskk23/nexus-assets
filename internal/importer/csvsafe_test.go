package importer

import "testing"

func TestDefuseRoundTrips(t *testing.T) {
	for in, want := range map[string]string{
		"=1+2": "'=1+2", "@SUM(A1)": "'@SUM(A1)", "+cmd": "'+cmd", "-2+3": "'-2+3", "\tx": "'\tx",
		"-20": "-20", "+5": "+5", "1e5": "1e5", "": "", "A-01": "A-01", "'plain": "'plain",
	} {
		got := defuse(in)
		if got != want {
			t.Errorf("defuse(%q) = %q, want %q", in, got, want)
		}
		if back := undefuse(got); back != in {
			t.Errorf("undefuse(defuse(%q)) = %q", in, back)
		}
	}
}
