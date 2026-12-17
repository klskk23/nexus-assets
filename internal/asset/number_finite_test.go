package asset

import (
	"errors"
	"testing"

	"github.com/klskk23/nexus-assets/internal/model"
	"github.com/klskk23/nexus-assets/internal/schema"
)

// Decision 246: NaN and infinity are not numbers a field can hold. They passed
// the min/max checks (every comparison with NaN is false) and then failed to
// encode as JSON -- a 500 instead of a message on the field.
func TestNumberFieldsRefuseNaNAndInfinity(t *testing.T) {
	f := newFixture(t)
	n, err := f.schema.CreateField(f.ctx, schema.CreateFieldInput{Key: "watts", Label: "功率", Type: model.FieldNumber})
	if err != nil {
		t.Fatal(err)
	}
	if err := f.schema.Bind(f.ctx, f.catID, n.ID, 40); err != nil {
		t.Fatal(err)
	}
	for _, v := range []string{"NaN", "Inf", "-Inf", "+Infinity"} {
		_, err := f.save(t, SaveInput{Attrs: map[string]any{"mac": "00:11:22:33:44:55", "watts": v}})
		var fe FieldErrors
		if !errors.As(err, &fe) {
			t.Errorf("%s: want a field error on watts, got %v", v, err)
			continue
		}
		if _, ok := fe["watts"]; !ok {
			t.Errorf("%s: want a field error on watts, got %v", v, err)
		}
	}
}
