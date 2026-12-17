package auth

import (
	"context"
	"errors"
	"path/filepath"
	"testing"

	"github.com/klskk23/nexus-assets/internal/authz"
	"github.com/klskk23/nexus-assets/internal/i18n"
	"github.com/klskk23/nexus-assets/internal/model"
	"github.com/klskk23/nexus-assets/internal/store"
)

func newUserStore(t *testing.T) (*Store, *store.Store, context.Context) {
	t.Helper()
	ctx := context.Background()
	db, err := store.Open(filepath.Join(t.TempDir(), "a.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	if err := db.Migrate(ctx); err != nil {
		t.Fatal(err)
	}
	return NewStore(db), db, ctx
}

func newUser(t *testing.T, s *Store, ctx context.Context, email, roleID string) model.User {
	t.Helper()
	u, err := s.Create(ctx, CreateInput{Email: email, AuthType: model.AuthLocal, Password: "correct-horse", RoleID: roleID})
	if err != nil {
		t.Fatal(err)
	}
	return u
}

// The last administrator cannot be moved off the role, by anybody. Decision
// 234 means only an administrator reaches this through the API -- and the
// only one left is refused by the self-demotion guard first -- so the domain
// guard is tested here, where nothing in front of it can answer instead.
func TestTheLastAdministratorCannotBeDemoted(t *testing.T) {
	s, _, ctx := newUserStore(t)
	admin := newUser(t, s, ctx, "admin@example.com", authz.AdminRoleID)
	other := newUser(t, s, ctx, "other@example.com", authz.UserRoleID)
	if _, err := s.SetRole(ctx, admin.ID, authz.UserRoleID, other.ID); !errors.Is(err, authz.ErrLastAdmin) {
		t.Fatalf("want ErrLastAdmin, got %v", err)
	}
	if _, err := s.SetRole(ctx, admin.ID, authz.UserRoleID, admin.ID); !errors.Is(err, authz.ErrSelfDemote) {
		t.Fatalf("want ErrSelfDemote, got %v", err)
	}
}

// Review F-7c: an account that cannot be created says why. A short password
// came back as a plain error and a taken address as a raw UNIQUE failure, so
// the person creating the account read "server error" for both.
func TestCreateExplainsARefusedAccount(t *testing.T) {
	s, _, ctx := newUserStore(t)
	_, err := s.Create(ctx, CreateInput{Email: "short@example.com", AuthType: model.AuthLocal, Password: "1234567", RoleID: authz.UserRoleID})
	if !errors.Is(err, ErrValidation) || !i18n.HasKey(err, i18n.KeyPasswordTooShort) {
		t.Errorf("short password: %v", err)
	}
	newUser(t, s, ctx, "taken@example.com", authz.UserRoleID)
	_, err = s.Create(ctx, CreateInput{Email: " Taken@Example.com ", AuthType: model.AuthLocal, Password: "correct-horse", RoleID: authz.UserRoleID})
	if !errors.Is(err, ErrValidation) || !i18n.HasKey(err, i18n.KeyEmailTaken) {
		t.Errorf("taken address: %v", err)
	}
}

// Decision 236: an account tied to one Google identity is not handed to
// another that arrives with the same address. A Workspace reassigns bob@corp
// to a new hire; the new hire signs in and used to receive the old account
// and its role. The subject was recorded for exactly this and never compared.
func TestOIDCRefusesASecondIdentityForATiedAccount(t *testing.T) {
	s, _, ctx := newUserStore(t)
	first, err := UpsertUser(ctx, s, IDTokenClaims{Subject: "sub-old", Email: "bob@corp.example", EmailVerified: true})
	if err != nil {
		t.Fatal(err)
	}
	if again, err := UpsertUser(ctx, s, IDTokenClaims{Subject: "sub-old", Email: "bob@corp.example", EmailVerified: true}); err != nil || again.ID != first.ID {
		t.Fatalf("the same identity signs in to the same account: %v %v", again.ID, err)
	}
	if _, err := UpsertUser(ctx, s, IDTokenClaims{Subject: "sub-new", Email: "bob@corp.example", EmailVerified: true}); !errors.Is(err, ErrOIDCSubjectMismatch) {
		t.Fatalf("want ErrOIDCSubjectMismatch, got %v", err)
	}
}
