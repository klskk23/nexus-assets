package auth

import (
	"fmt"

	"golang.org/x/crypto/bcrypt"

	"github.com/klskk23/nexus-assets/internal/i18n"
)

// HashPassword prepares a local account password for storage.
//
// Too short is the person's mistake and says so; it used to be a plain error,
// which reached the screen as "server error".
func HashPassword(plain string) (string, error) {
	if len(plain) < 8 {
		return "", i18n.Wrap(ErrValidation, i18n.KeyPasswordTooShort)
	}
	b, err := bcrypt.GenerateFromPassword([]byte(plain), bcrypt.DefaultCost)
	if err != nil {
		return "", fmt.Errorf("hash password: %w", err)
	}
	return string(b), nil
}

// CheckPassword verifies a plaintext password against a stored hash.
func CheckPassword(hash, plain string) bool {
	return bcrypt.CompareHashAndPassword([]byte(hash), []byte(plain)) == nil
}
