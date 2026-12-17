package httpapi

import (
	"net/http"
	"strings"
	"testing"
)

// An illegal move says what is wrong with it, in the request's language.
// It used to come back as "服务器内部错误" on every field: the model layer
// returned plain errors with no catalogue key, and userText falls back to the
// internal-error sentence for anything it cannot translate.
func TestIllegalTransitionSaysWhyInBothLanguages(t *testing.T) {
	h := newHarness(t)
	h.seed(t, 0, 1)
	id := h.firstAssetID(t)
	if rec := h.post(t, "/api/transfers", `{"asset_ids":["`+id+`"],"to_status":"retired"}`); rec.Code != http.StatusCreated {
		t.Fatalf("retire: %d %s", rec.Code, rec.Body.String())
	}
	// Status labels are data with one wording (they are not in the catalogue),
	// so both languages name the status as it is stored; the sentence around
	// it is what changes.
	for lang, want := range map[string]string{"zh-CN": "「已报废」是终态", "en": "is a final status"} {
		rec := h.doLang(t, lang, http.MethodPost, "/api/transfers",
			`{"asset_ids":["`+id+`"],"to_status":"in_stock","check_in":true}`)
		env := decode[Envelope](t, rec)
		if rec.Code != http.StatusUnprocessableEntity || env.Error.Code != CodeIllegalTransition {
			t.Fatalf("%s: %d %s", lang, rec.Code, rec.Body.String())
		}
		if !strings.Contains(env.Error.Fields["to_status"], want) {
			t.Errorf("%s: the reason should name the status, got %q", lang, env.Error.Fields["to_status"])
		}
	}
}

// Creating a device in a status that does not exist is a field error on
// status, not a success (decision 242).
func TestCreateAssetRefusesAnUnknownStatus(t *testing.T) {
	h := newHarness(t)
	rec := h.post(t, "/api/assets", `{"category_id":"`+h.catID+`","status":"bogus","owner_id":"`+h.userID+
		`","holder_type":"entity","holder_id":"`+h.locID+`","attrs":{"mac":"001A2B3C0001"}}`)
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("want 422, got %d %s", rec.Code, rec.Body.String())
	}
	if env := decode[Envelope](t, rec); env.Error.Fields["status"] == "" {
		t.Errorf("the refusal should point at the status field: %+v", env.Error)
	}
}
