package model

import "testing"

func TestValueTextWritesNumbersInDecimal(t *testing.T) {
	for in, want := range map[any]string{
		float64(4500012345): "4500012345",
		float64(100):        "100",
		float64(1.5):        "1.5",
		float64(0.1):        "0.1",
		float64(-20):        "-20",
		"A-01":              "A-01",
		true:                "true",
	} {
		if got := ValueText(in); got != want {
			t.Errorf("ValueText(%v) = %q, want %q", in, got, want)
		}
	}
	if ValueText(nil) != "" {
		t.Error("nil is empty")
	}
}
