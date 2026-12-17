package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

// The route table gin prints in debug mode is a page of noise per scenario.
func init() { gin.SetMode(gin.TestMode) }

// End-to-end fixture (decision 248).
//
// The server is assembled by setup() and handler() -- the same two calls
// `nexus` makes -- and listens on a real socket. Credentials come from signing
// in with a password, not from a token minted beside the server, and every
// scenario ends by reconciling the database it produced: a flow that answers
// 200 at every step and leaves the stored state disagreeing with itself is a
// failure here, not a pass.
//
// internal/httpapi has its own harness, and it builds the schema store
// without the asset effects main installs. That is fine for testing a
// handler; it is not the system anybody runs, which is why these tests live
// next to main instead.

const (
	e2eAdminEmail    = "admin@example.com"
	e2eAdminPassword = "test-password-only"
)

type e2eApp struct {
	t     *testing.T
	app   *app
	srv   *httptest.Server
	admin *e2eClient
}

// newE2E starts a server on a fresh database and signs the bootstrap
// administrator in.
func newE2E(t *testing.T) *e2eApp {
	t.Helper()
	verifyCLIEnvironment(t)
	ctx := context.Background()
	a, err := setup(ctx)
	if err != nil {
		t.Fatalf("setup: %v", err)
	}
	// Cleanups run last-registered first: the server stops, the database is
	// reconciled, and only then closed.
	t.Cleanup(func() {
		if err := a.db.Close(); err != nil {
			t.Errorf("close database: %v", err)
		}
	})
	t.Cleanup(func() {
		if t.Failed() {
			return
		}
		if err := runVerify(ctx, a); err != nil {
			t.Errorf("the scenario left a database that does not reconcile: %v", err)
		}
	})
	h, err := a.handler()
	if err != nil {
		t.Fatalf("handler: %v", err)
	}
	srv := httptest.NewServer(h)
	t.Cleanup(srv.Close)

	e := &e2eApp{t: t, app: a, srv: srv}
	e.admin = e.login(e2eAdminEmail, e2eAdminPassword)
	return e
}

// client is an anonymous browser: its own cookie jar, no token.
func (e *e2eApp) client() *e2eClient {
	e.t.Helper()
	jar, err := cookiejar.New(nil)
	if err != nil {
		e.t.Fatal(err)
	}
	return &e2eClient{t: e.t, base: e.srv.URL, http: &http.Client{Jar: jar}}
}

// login signs in with a password, the way the sign-in page does.
func (e *e2eApp) login(email, password string) *e2eClient {
	e.t.Helper()
	c := e.client()
	res := c.must(http.StatusOK, http.MethodPost, "/api/auth/login",
		map[string]string{"email": email, "password": password})
	c.token = res.str("token")
	if c.token == "" {
		e.t.Fatalf("login %s: no token in %s", email, res)
	}
	c.userID = res.obj("user").str("id")
	return c
}

type e2eClient struct {
	t      *testing.T
	base   string
	http   *http.Client
	token  string
	userID string
	lang   string
}

// do sends one request. A string body is sent as-is; anything else is
// encoded as JSON.
func (c *e2eClient) do(method, path string, body any) e2eResp {
	c.t.Helper()
	var reader io.Reader
	contentType := ""
	switch b := body.(type) {
	case nil:
	case string:
		reader, contentType = strings.NewReader(b), "application/json"
	case e2eRaw:
		reader, contentType = bytes.NewReader(b.body), b.contentType
	default:
		raw, err := json.Marshal(b)
		if err != nil {
			c.t.Fatal(err)
		}
		reader, contentType = bytes.NewReader(raw), "application/json"
	}
	req, err := http.NewRequest(method, c.base+path, reader)
	if err != nil {
		c.t.Fatal(err)
	}
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	if c.token != "" {
		req.Header.Set("Authorization", "Bearer "+c.token)
	}
	if c.lang != "" {
		req.Header.Set("Accept-Language", c.lang)
	}
	res, err := c.http.Do(req)
	if err != nil {
		c.t.Fatalf("%s %s: %v", method, path, err)
	}
	defer func() { _ = res.Body.Close() }()
	raw, err := io.ReadAll(res.Body)
	if err != nil {
		c.t.Fatal(err)
	}
	return e2eResp{status: res.StatusCode, body: raw, header: res.Header, label: method + " " + path}
}

// must is do with the status the step is expected to answer.
func (c *e2eClient) must(status int, method, path string, body any) e2eResp {
	c.t.Helper()
	res := c.do(method, path, body)
	if res.status != status {
		c.t.Fatalf("%s: want %d, got %s", res.label, status, res)
	}
	return res
}

// e2eRaw is a body sent with a content type of its own choosing.
type e2eRaw struct {
	body        []byte
	contentType string
}

type e2eResp struct {
	status int
	body   []byte
	header http.Header
	label  string
}

func (r e2eResp) String() string {
	b := string(r.body)
	if len(b) > 600 {
		b = b[:600] + "…"
	}
	return fmt.Sprintf("%d %s", r.status, b)
}

func (r e2eResp) json() e2eObj {
	var v map[string]any
	if err := json.Unmarshal(r.body, &v); err != nil {
		panic(fmt.Sprintf("%s: not a JSON object: %s", r.label, r))
	}
	return v
}

func (r e2eResp) list() []e2eObj {
	var raw any
	if err := json.Unmarshal(r.body, &raw); err != nil {
		panic(fmt.Sprintf("%s: not JSON: %s", r.label, r))
	}
	items, ok := raw.([]any)
	if !ok {
		items, _ = raw.(map[string]any)["items"].([]any)
	}
	out := make([]e2eObj, 0, len(items))
	for _, it := range items {
		out = append(out, it.(map[string]any))
	}
	return out
}

func (r e2eResp) str(key string) string { return r.json().str(key) }
func (r e2eResp) obj(key string) e2eObj { return r.json().obj(key) }

// errorCode is the machine-readable code of a refusal.
func (r e2eResp) errorCode() string { return r.json().obj("error").str("code") }

type e2eObj map[string]any

func (o e2eObj) str(key string) string {
	s, _ := o[key].(string)
	return s
}

func (o e2eObj) num(key string) float64 {
	n, _ := o[key].(float64)
	return n
}

func (o e2eObj) obj(key string) e2eObj {
	m, _ := o[key].(map[string]any)
	return m
}

// world is the smallest ledger a business flow can run in: a warehouse that
// takes returns, and one category.
type e2eWorld struct {
	warehouse string
	category  string
}

func (e *e2eApp) world() e2eWorld {
	e.t.Helper()
	wh := e.admin.must(http.StatusCreated, http.MethodPost, "/api/holders",
		map[string]any{"type": "location", "name": "上海仓库"}).str("id")
	e.admin.must(http.StatusOK, http.MethodPatch, "/api/holders/"+wh,
		map[string]any{"is_default_stock": true})
	cat := e.admin.must(http.StatusCreated, http.MethodPost, "/api/categories",
		map[string]any{"code": "RT", "name": "路由器"}).str("id")
	return e2eWorld{warehouse: wh, category: cat}
}

// asset records one device in the warehouse.
func (e *e2eApp) asset(w e2eWorld, categoryID string, attrs map[string]any) e2eObj {
	e.t.Helper()
	return e.admin.must(http.StatusCreated, http.MethodPost, "/api/assets", map[string]any{
		"category_id": categoryID, "status": "in_stock", "owner_id": e.admin.userID,
		"holder_type": "entity", "holder_id": w.warehouse, "attrs": attrs,
	}).json()
}

// The fixture itself: the server answers, the administrator is signed in by
// password, and a database nobody has written to reconciles.
func TestE2EServerStartsAndSignsIn(t *testing.T) {
	e := newE2E(t)
	me := e.admin.must(http.StatusOK, http.MethodGet, "/api/me", nil)
	if me.str("email") != e2eAdminEmail {
		t.Fatalf("/me answered for someone else: %s", me)
	}
	w := e.world()
	e.asset(w, w.category, map[string]any{})
}
