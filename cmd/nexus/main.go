// Command nexus is the whole application: API, static frontend and the
// reconciliation subcommand, in one binary.
package main

import (
	"context"
	"fmt"
	"io/fs"
	"log"
	"net/http"
	"os"
	"time"

	"github.com/klskk23/nexus-assets/internal/asset"
	"github.com/klskk23/nexus-assets/internal/audit"
	"github.com/klskk23/nexus-assets/internal/auth"
	"github.com/klskk23/nexus-assets/internal/authz"
	"github.com/klskk23/nexus-assets/internal/config"
	"github.com/klskk23/nexus-assets/internal/holder"
	"github.com/klskk23/nexus-assets/internal/httpapi"
	"github.com/klskk23/nexus-assets/internal/importer"
	"github.com/klskk23/nexus-assets/internal/schema"
	"github.com/klskk23/nexus-assets/internal/store"
	"github.com/klskk23/nexus-assets/internal/transfer"
	"github.com/klskk23/nexus-assets/web"
)

type app struct {
	cfg       *config.Config
	db        *store.Store
	users     *auth.Store
	schema    *schema.Store
	holders   *holder.Store
	assets    *asset.Service
	transfers *transfer.Service
	importer  *importer.Service
	audit     *audit.Store
}

func main() {
	if err := run(os.Args[1:]); err != nil {
		log.Fatalf("nexus: %v", err)
	}
}

// version is stamped in at build time (-ldflags "-X main.version=vX.Y.Z").
// "dev" is what a `go build` with no release behind it honestly is.
var version = "dev"

func run(args []string) error {
	ctx := context.Background()

	// Both of these answer without a database, and must: one is read every
	// thirty seconds by the container runtime, and the other is what somebody
	// runs when the server will not start.
	if len(args) > 0 {
		switch args[0] {
		case "healthcheck":
			return runHealthcheck(args[1:])
		case "version":
			fmt.Println(version)
			return nil
		}
	}

	a, err := setup(ctx)
	if err != nil {
		return err
	}
	// Closing on the way out: whatever it reports, the process is leaving.
	defer func() { _ = a.db.Close() }()

	if len(args) > 0 {
		switch args[0] {
		case "verify":
			return runVerify(ctx, a)
		case "seed":
			n := 10000
			if len(args) > 1 {
				if _, err := fmt.Sscanf(args[1], "%d", &n); err != nil {
					return fmt.Errorf("seed count %q: %w", args[1], err)
				}
			}
			return runSeed(ctx, a, n)
		default:
			return fmt.Errorf("unknown subcommand %q (known: verify, seed, healthcheck, version)", args[0])
		}
	}
	return a.serve()
}

func setup(ctx context.Context) (*app, error) {
	cfg, err := config.Load()
	if err != nil {
		return nil, err
	}
	cfg.Version = version
	db, err := store.Open(cfg.DBPath)
	if err != nil {
		return nil, err
	}
	if err := db.Migrate(ctx); err != nil {
		_ = db.Close()
		return nil, err
	}
	// Runs once, after the schema is in place: the stored rules need a syntax
	// tree to be rewritten, which SQL has none of.
	if err := db.TranslateExpressions(ctx); err != nil {
		_ = db.Close()
		return nil, err
	}
	sch := schema.NewWithEffects(db, asset.NewSchemaEffects())
	a := &app{
		cfg: cfg, db: db,
		users:   auth.NewStore(db),
		schema:  sch,
		holders: holder.New(db),
		assets:  asset.NewService(db, sch),
	}
	a.transfers = transfer.New(db, a.holders)
	a.importer = importer.New(db, sch, a.holders, a.users, a.assets)
	a.audit = audit.New(db)

	created, err := auth.Bootstrap(ctx, a.users, cfg.AdminEmail, cfg.AdminPassword)
	if err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("bootstrap admin: %w", err)
	}
	if created {
		log.Printf("created the initial admin account %s", cfg.AdminEmail)
	}
	return a, nil
}

// handler assembles the whole HTTP surface exactly as the server runs it.
// The end-to-end tests mount this same value, so what they exercise is the
// production wiring and not a test harness that resembles it.
func (a *app) handler() (http.Handler, error) {
	webFS, err := fs.Sub(web.Dist, "dist")
	if err != nil {
		return nil, fmt.Errorf("mount embedded frontend: %w", err)
	}
	issuer := auth.NewIssuer(a.cfg.JWTSecret, a.cfg.JWTTTL)

	checker := auth.DomainChecker{Allowed: a.cfg.AllowedDomains, RequireHD: a.cfg.OIDCRequireHD}
	oidcFlow, err := auth.NewOIDC(context.Background(), a.cfg.OIDCIssuer,
		a.cfg.OIDCClientID, a.cfg.OIDCClientSecret, a.cfg.OIDCRedirectURL, checker)
	if err != nil {
		return nil, fmt.Errorf("configure Google sign-in: %w", err)
	}
	if oidcFlow == nil {
		log.Print("Google sign-in is not configured; local accounts only")
	}

	sessions := auth.NewSessions(a.db, a.cfg.RefreshTTL)
	keys := auth.NewKeys(a.db)
	roles := authz.NewRoles(a.db)

	srv := httpapi.NewServer(a.cfg, a.db, issuer, a.users, a.schema, a.holders, a.assets,
		a.transfers, a.importer, a.audit, oidcFlow, sessions, keys, roles, webFS)
	return srv.Router(), nil
}

// Server timeouts (decision 239). gin's Run is a bare ListenAndServe with
// none, so one client that opens a connection and trickles its headers holds
// a goroutine and a file descriptor for as long as it likes.
//
// The read and write bounds are generous on purpose: an import uploads a file
// and an export streams up to ten thousand rows, and both are legitimate
// requests that take a while on a slow link.
const (
	readHeaderTimeout = 10 * time.Second
	readTimeout       = 5 * time.Minute
	writeTimeout      = 5 * time.Minute
	idleTimeout       = 2 * time.Minute
)

func (a *app) serve() error {
	h, err := a.handler()
	if err != nil {
		return err
	}
	server := &http.Server{
		Addr:              a.cfg.Addr,
		Handler:           h,
		ReadHeaderTimeout: readHeaderTimeout,
		ReadTimeout:       readTimeout,
		WriteTimeout:      writeTimeout,
		IdleTimeout:       idleTimeout,
	}
	log.Printf("nexus %s listening on %s (database %s)", version, a.cfg.Addr, a.cfg.DBPath)
	return server.ListenAndServe()
}
