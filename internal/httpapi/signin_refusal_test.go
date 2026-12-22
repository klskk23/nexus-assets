package httpapi

import (
	"errors"
	"testing"

	"github.com/klskk23/nexus-assets/internal/i18n"
)

// W-13: a refused Google sign-in reaches the sign-in page as a code it knows,
// never as a sentence, so the page has nothing to print verbatim.
func TestSignInRefusalIsACode(t *testing.T) {
	for _, c := range []struct {
		err  error
		want string
	}{
		{i18n.Wrap(errors.New("x"), i18n.KeyOIDCDomainRefused, "gmail.com"), "domain_not_allowed"},
		{i18n.Wrap(errors.New("x"), i18n.KeyOIDCHDNotAllowed, "other.example"), "domain_not_allowed"},
		{i18n.Wrap(errors.New("x"), i18n.KeyOIDCNoHostedDomain), "no_hosted_domain"},
		{i18n.Wrap(errors.New("x"), i18n.KeyOIDCSubjectMismatch), "subject_mismatch"},
		{i18n.Wrap(errors.New("x"), i18n.KeyOIDCExchangeFailed), "oidc_failed"},
		// What DomainChecker returns: a bare message, not a wrapped sentinel.
		{i18n.M(i18n.KeyOIDCEmailUnverified), "email_unverified"},
		{i18n.M(i18n.KeyOIDCNoEmail), "no_email"},
		{i18n.M(i18n.KeyOIDCEmailMalformed, "a@"), "email_malformed"},
		{i18n.M(i18n.KeyOIDCDomainRefused, "gmail.com"), "domain_not_allowed"},
		{errors.New("anything else"), "oidc_failed"},
	} {
		if got := signInRefusal(c.err); got != c.want {
			t.Errorf("%v: got %q, want %q", c.err, got, c.want)
		}
	}
}
