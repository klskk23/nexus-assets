package asset

import (
	"errors"
	"testing"

	"github.com/klskk23/nexus-assets/internal/model"
)

// Decision 242: a new device starts in a status and with a holder that exist.
// Before, POST /assets with status "bogus" answered 201 and the device could
// never be moved again: every later transition was from a status nobody knew.
func TestCreateRefusesAnUnknownStatusOrHolder(t *testing.T) {
	f := newFixture(t)
	cases := map[string]struct {
		in   SaveInput
		want error
	}{
		"unknown status":  {SaveInput{Status: "bogus"}, model.ErrUnknownStatus},
		"made-up type":    {SaveInput{Holder: model.Holder{Type: "nope", ID: f.locID}}, model.ErrUnknownHolder},
		"missing entity":  {SaveInput{Holder: model.Holder{Type: model.HolderTypeEntity, ID: "missing"}}, model.ErrUnknownHolder},
		"missing account": {SaveInput{Holder: model.Holder{Type: model.HolderTypeUser, ID: "missing"}}, model.ErrUnknownHolder},
	}
	mac := 0
	for name, c := range cases {
		mac++
		c.in.Attrs = map[string]any{"mac": "00:11:22:33:44:" + string(rune('A'+mac)) + "0"}
		if _, err := f.save(t, c.in); !errors.Is(err, c.want) {
			t.Errorf("%s: want %v, got %v", name, c.want, err)
		}
	}
	res, err := f.svc.List(f.ctx, ListFilter{})
	if err != nil {
		t.Fatal(err)
	}
	if res.Total != 0 {
		t.Errorf("no refused device should have been written, found %d", res.Total)
	}
}
