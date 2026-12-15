package api

import (
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/rs/zerolog/log"

	"github.com/AZURIIEAL/openscale/control-plane/internal/auth"
	"github.com/AZURIIEAL/openscale/control-plane/internal/db"
	"github.com/AZURIIEAL/openscale/control-plane/internal/sso"
)

// ssoCookie carries the state, PKCE verifier and destination of a sign-in
// that is away at the provider. Lax, so it returns with the provider's
// top-level redirect back.
const (
	ssoCookie    = "os_sso"
	ssoCookieTTL = 10 * time.Minute
)

var ssoClient = &http.Client{Timeout: 15 * time.Second}

type ssoProviderInfo struct {
	Name  string `json:"name"`
	Label string `json:"label"`
}

// SSOProviders handles GET /api/auth/sso: the sign-in buttons to show.
func (h *AuthHandler) SSOProviders(w http.ResponseWriter, r *http.Request) {
	out := []ssoProviderInfo{}
	for _, p := range h.cfg.SSO {
		out = append(out, ssoProviderInfo{Name: p.Name, Label: p.Label})
	}
	writeJSON(w, http.StatusOK, out)
}

func (h *AuthHandler) ssoProvider(name string) (sso.Provider, bool) {
	for _, p := range h.cfg.SSO {
		if p.Name == name {
			return p, true
		}
	}
	return sso.Provider{}, false
}

// callbackURL is where the provider sends the browser back: on the public
// address when one is configured, else on the address the browser used.
func (h *AuthHandler) callbackURL(r *http.Request, provider string) string {
	base := strings.TrimRight(h.cfg.PublicURL, "/")
	if base == "" {
		scheme := "http"
		if r.TLS != nil || h.cfg.CookieSecure {
			scheme = "https"
		}
		if p := r.Header.Get("X-Forwarded-Proto"); p == "http" || p == "https" {
			scheme = p
		}
		base = scheme + "://" + r.Host
	}
	return base + "/api/auth/sso/" + provider + "/callback"
}

// SSOStart handles GET /api/auth/sso/{provider}?next=/path: off to the provider.
func (h *AuthHandler) SSOStart(w http.ResponseWriter, r *http.Request) {
	p, ok := h.ssoProvider(chi.URLParam(r, "provider"))
	if !ok {
		http.Error(w, "this sign-in provider is not set up", http.StatusNotFound)
		return
	}
	state, verifier, err := sso.NewState()
	if err != nil {
		http.Error(w, "could not start sign-in", http.StatusInternalServerError)
		return
	}
	next := base64.RawURLEncoding.EncodeToString([]byte(sso.SafeNext(r.URL.Query().Get("next"))))
	http.SetCookie(w, &http.Cookie{
		Name: ssoCookie, Value: state + "." + verifier + "." + next, Path: "/api/auth/sso",
		MaxAge: int(ssoCookieTTL.Seconds()), HttpOnly: true, Secure: h.cfg.CookieSecure, SameSite: http.SameSiteLaxMode,
	})
	http.Redirect(w, r, p.AuthCodeURL(h.callbackURL(r, p.Name), state, verifier), http.StatusFound)
}

// SSOCallback handles GET /api/auth/sso/{provider}/callback: the provider
// sends the browser back with a code. Whatever happens, the browser ends
// up on the site: at its destination, or at sign-in with ?sso_error=.
func (h *AuthHandler) SSOCallback(w http.ResponseWriter, r *http.Request) {
	p, ok := h.ssoProvider(chi.URLParam(r, "provider"))
	if !ok {
		http.Error(w, "this sign-in provider is not set up", http.StatusNotFound)
		return
	}
	fail := func(code string) { http.Redirect(w, r, "/?sso_error="+code, http.StatusFound) }
	http.SetCookie(w, &http.Cookie{Name: ssoCookie, Value: "", Path: "/api/auth/sso", MaxAge: -1,
		HttpOnly: true, Secure: h.cfg.CookieSecure, SameSite: http.SameSiteLaxMode})

	q := r.URL.Query()
	if q.Get("error") != "" {
		fail("cancelled")
		return
	}
	c, err := r.Cookie(ssoCookie)
	if err != nil {
		fail("state")
		return
	}
	parts := strings.Split(c.Value, ".")
	if len(parts) != 3 || q.Get("state") == "" || subtle.ConstantTimeCompare([]byte(parts[0]), []byte(q.Get("state"))) != 1 {
		fail("state")
		return
	}
	nextRaw, _ := base64.RawURLEncoding.DecodeString(parts[2])
	next := sso.SafeNext(string(nextRaw))

	ctx, cancel := timeout(r)
	defer cancel()
	id, err := p.Identify(ctx, ssoClient, q.Get("code"), h.callbackURL(r, p.Name), parts[1])
	if err != nil {
		log.Warn().Err(err).Str("provider", p.Name).Msg("sso sign-in failed at the provider")
		fail("provider")
		return
	}
	if id.Email == "" || !id.EmailVerified {
		fail("unverified")
		return
	}
	user, err := h.db.SSOSignIn(ctx, p.Name, id.Subject, id.Email, id.Name)
	if errors.Is(err, db.ErrNotFound) && h.cfg.signupAllowed() {
		user, err = h.ssoSignUp(r, p.Name, id)
	}
	if errors.Is(err, errNoSeat) {
		fail("no_seat")
		return
	}
	if errors.Is(err, db.ErrNotFound) {
		_ = h.db.RecordAudit(ctx, db.AuditEntry{Action: "auth.sso_refused", Target: p.Name + ":" + id.Email, IP: clientIP(r)})
		fail("no_account")
		return
	}
	if err != nil {
		log.Error().Err(err).Msg("sso sign-in")
		fail("error")
		return
	}
	if err := h.startSession(ctx, w, r, user); err != nil {
		fail("error")
		return
	}
	_ = h.db.RecordAudit(ctx, db.AuditEntry{UserID: user.ID, Action: "auth.login", Target: p.Name + ":" + id.Email, IP: clientIP(r)})
	http.Redirect(w, r, next, http.StatusFound)
}

// Identities handles GET /api/auth/identities: the outside accounts the
// caller signs in with.
func (h *AuthHandler) Identities(w http.ResponseWriter, r *http.Request) {
	id, _ := identityFrom(r.Context())
	ctx, cancel := timeout(r)
	defer cancel()
	list, err := h.db.ListUserIdentities(ctx, id.User.ID)
	if err != nil {
		writeAuthErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

// ssoSignUp makes an account for a newcomer who signed in with a provider,
// where sign-up is on: their own organization, linked to the provider.
// ErrNotFound when the email belongs to a disabled account.
func (h *AuthHandler) ssoSignUp(r *http.Request, provider string, id sso.Identity) (auth.User, error) {
	ctx, cancel := timeout(r)
	defer cancel()
	name := strings.TrimSpace(id.Name)
	if name == "" {
		name = id.Email
	}
	if n := []rune(name); len(n) > maxNameLen {
		name = string(n[:maxNameLen])
	}
	if err := h.newcomerSeat(ctx, id.Email); err != nil {
		return auth.User{}, err
	}
	orgName := defaultOrgName(name)
	user, orgs, err := h.db.SignUp(ctx, id.Email, name, "", orgName, orgSlug(orgName))
	if errors.Is(err, db.ErrConflict) {
		return auth.User{}, fmt.Errorf("sso sign-up for a disabled account: %w", db.ErrNotFound)
	}
	if err != nil {
		return auth.User{}, err
	}
	if err := h.db.LinkIdentity(ctx, provider, id.Subject, user.ID, id.Email); err != nil {
		return auth.User{}, err
	}
	for _, o := range orgs {
		_ = h.db.RecordAudit(ctx, db.AuditEntry{OrgID: o.ID, UserID: user.ID, Action: "auth.signup", Target: provider + ":" + id.Email, IP: clientIP(r)})
	}
	return user, nil
}
