package httpapi

import (
	"bytes"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"
)

// Decision 239: every response carries the headers that make a stolen
// localStorage token less likely -- no sniffing, no framing, no referrer
// leaking ids to elsewhere, and a CSP that refuses scripts from anywhere but
// here.
func TestResponsesCarrySecurityHeaders(t *testing.T) {
	h := newHarness(t)
	for _, path := range []string{"/api/health", "/api/docs/", "/api/me"} {
		rec := h.get(t, path)
		for header, want := range map[string]string{
			"X-Content-Type-Options":  "nosniff",
			"X-Frame-Options":         "DENY",
			"Referrer-Policy":         "same-origin",
			"Content-Security-Policy": "script-src 'self'",
		} {
			if got := rec.Header().Get(header); !strings.Contains(got, want) {
				t.Errorf("%s: %s = %q, want it to contain %q", path, header, got, want)
			}
		}
	}
}

// The CSP allows scripts from this origin only, so the API docs page cannot
// carry an inline one.
func TestDocsPageHasNoInlineScript(t *testing.T) {
	body, err := docsFS.ReadFile("docs/index.html")
	if err != nil {
		t.Fatal(err)
	}
	for _, tag := range regexp.MustCompile(`<script[^>]*>`).FindAllString(string(body), -1) {
		if !strings.Contains(tag, "src=") {
			t.Errorf("inline script on the docs page: %s", tag)
		}
	}
}

// A cross-site form can post text/plain without a preflight, and sign a
// victim's browser into the attacker's account (login CSRF). JSON with the
// right content type cannot be sent cross-site without CORS saying yes.
func TestLoginRefusesABodyThatIsNotDeclaredJSON(t *testing.T) {
	h := newHarness(t)
	req := httptest.NewRequest(http.MethodPost, "/api/auth/login",
		strings.NewReader(`{"email":"admin@example.com","password":"correct-horse"}`))
	req.Header.Set("Content-Type", "text/plain")
	rec := httptest.NewRecorder()
	h.router.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnsupportedMediaType {
		t.Errorf("want 415, got %d %s", rec.Code, rec.Body.String())
	}
}

// countingReader is a request body of n bytes that remembers how much of it
// was read.
type countingReader struct {
	r    io.Reader
	read int64
}

func (c *countingReader) Read(p []byte) (int, error) {
	n, err := c.r.Read(p)
	c.read += int64(n)
	return n, err
}

// An oversized upload is refused without reading it. The size check used to
// run after gin had parsed the whole multipart body -- into memory up to
// 32 MiB, onto disk past it (and the scratch image has no /tmp).
func TestOversizedUploadIsRefusedWithoutReadingIt(t *testing.T) {
	h := newHarness(t)
	var head bytes.Buffer
	mw := multipart.NewWriter(&head)
	if err := mw.WriteField("category_id", h.catID); err != nil {
		t.Fatal(err)
	}
	if _, err := mw.CreateFormFile("file", "big.csv"); err != nil {
		t.Fatal(err)
	}
	const size = 64 << 20
	body := &countingReader{r: io.MultiReader(&head, io.LimitReader(zeros{}, size))}
	req := httptest.NewRequest(http.MethodPost, "/api/import/preview", body)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	req.Header.Set("Authorization", "Bearer "+h.token)
	rec := httptest.NewRecorder()
	h.router.ServeHTTP(rec, req)
	if rec.Code != http.StatusRequestEntityTooLarge {
		t.Errorf("want 413, got %d %s", rec.Code, rec.Body.String())
	}
	if body.read > 2*maxUploadBytes {
		t.Errorf("read %d MiB of a 64 MiB body before refusing it", body.read>>20)
	}
}

type zeros struct{}

func (zeros) Read(p []byte) (int, error) {
	for i := range p {
		p[i] = 'a'
	}
	return len(p), nil
}

// A body that is not a form still says which part is missing, as the import
// dialog's error mapping expects; deploy/smoke.sh asserts the same. Bounding
// the upload first must not turn this into a generic refusal.
func TestImportWithoutAFormNamesTheMissingCategory(t *testing.T) {
	h := newHarness(t)
	for _, route := range []string{"/api/import/preview", "/api/import/commit"} {
		rec := h.post(t, route, `{}`)
		env := decode[Envelope](t, rec)
		if rec.Code != http.StatusBadRequest || env.Error.Fields["category_id"] == "" {
			t.Errorf("%s: want 400 on category_id, got %d %s", route, rec.Code, rec.Body.String())
		}
	}
}
