package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/AZURIIEAL/openscale/control-plane/internal/auth"
	"github.com/AZURIIEAL/openscale/control-plane/internal/db"
	"github.com/AZURIIEAL/openscale/control-plane/internal/projects"
)

const (
	invitationTTL    = 7 * 24 * time.Hour
	passwordResetTTL = 24 * time.Hour
	maxNameLen       = 80
	maxTokenNameLen  = 60
)

// AuthHandler serves sign-in: first-run setup, login and logout, the
// caller's account and API tokens, invitations and reset links, and the
// forward-auth check the gateway asks before proxying an embedded tool.
type AuthHandler struct {
	db            *db.DB
	cfg           AuthConfig
	limiter       *auth.LoginLimiter
	signupLimiter *auth.LoginLimiter
	seats         *Licensing
}

func NewAuthHandler(database *db.DB, cfg AuthConfig) *AuthHandler {
	return &AuthHandler{db: database, cfg: cfg,
		limiter:       auth.NewLoginLimiter(5, 15*time.Minute, nil),
		signupLimiter: auth.NewLoginLimiter(5, time.Hour, nil),
		seats:         newLicensing(database, cfg.License)}
}

func timeout(r *http.Request) (context.Context, context.CancelFunc) {
	return context.WithTimeout(r.Context(), 10*time.Second)
}

func decodeBody(w http.ResponseWriter, r *http.Request, v any) bool {
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(v); err != nil {
		http.Error(w, "invalid request body", http.StatusBadRequest)
		return false
	}
	return true
}

func cleanName(name string) (string, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return "", fmt.Errorf("name is required: %w", auth.ErrInvalid)
	}
	if len([]rune(name)) > maxNameLen {
		return "", fmt.Errorf("name must be at most %d characters: %w", maxNameLen, auth.ErrInvalid)
	}
	return name, nil
}

// statusResponse is what the browser needs to decide what to show.
type statusResponse struct {
	SetupRequired bool       `json:"setupRequired"`
	User          *auth.User `json:"user"`
	Orgs          []auth.Org `json:"orgs"`
	InfraControls bool       `json:"infraControls"`
	// SignupAllowed: people may create their own account here.
	SignupAllowed bool `json:"signupAllowed"`
	// Demo lists the demo accounts and their password on a demo install.
	Demo *DemoConfig `json:"demo,omitempty"`
}

func (h *AuthHandler) status(ctx context.Context, user *auth.User) (statusResponse, error) {
	st := statusResponse{User: user, Orgs: []auth.Org{}, InfraControls: h.cfg.infraAllowed(), Demo: h.cfg.Demo,
		SignupAllowed: h.cfg.signupAllowed()}
	if user == nil {
		n, err := h.db.CountUsers(ctx)
		if err != nil {
			return st, err
		}
		st.SetupRequired = n == 0
		return st, nil
	}
	orgs, err := h.db.ListUserOrgs(ctx, user.ID)
	if err != nil {
		return st, err
	}
	st.Orgs = orgs
	return st, nil
}

func (h *AuthHandler) writeStatus(w http.ResponseWriter, r *http.Request, code int, user *auth.User) {
	ctx, cancel := timeout(r)
	defer cancel()
	st, err := h.status(ctx, user)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, code, st)
}

// Status handles GET /api/auth/status: setup needed, or who is signed in.
func (h *AuthHandler) Status(w http.ResponseWriter, r *http.Request) {
	if id, ok := identityFrom(r.Context()); ok {
		h.writeStatus(w, r, http.StatusOK, &id.User)
		return
	}
	h.writeStatus(w, r, http.StatusOK, nil)
}

// startSession signs user in on this browser.
func (h *AuthHandler) startSession(ctx context.Context, w http.ResponseWriter, r *http.Request, user auth.User) error {
	plain, hash, err := auth.NewToken(auth.SessionTokenPrefix)
	if err != nil {
		return err
	}
	expires := time.Now().Add(h.cfg.SessionTTL)
	if err := h.db.CreateSession(ctx, hash, user.ID, expires, truncate(r.UserAgent(), 200), clientIP(r)); err != nil {
		return err
	}
	_ = h.db.TouchLogin(ctx, user.ID)
	http.SetCookie(w, &http.Cookie{
		Name: SessionCookie, Value: plain, Path: "/", Expires: expires,
		HttpOnly: true, Secure: h.cfg.CookieSecure, SameSite: http.SameSiteLaxMode,
	})
	return nil
}

func truncate(s string, n int) string {
	if len(s) > n {
		return s[:n]
	}
	return s
}

func (h *AuthHandler) clearCookie(w http.ResponseWriter) {
	http.SetCookie(w, &http.Cookie{
		Name: SessionCookie, Value: "", Path: "/", MaxAge: -1,
		HttpOnly: true, Secure: h.cfg.CookieSecure, SameSite: http.SameSiteLaxMode,
	})
}

type setupRequest struct {
	Email    string `json:"email"`
	Name     string `json:"name"`
	Password string `json:"password"`
	OrgName  string `json:"orgName"`
}

// Setup handles POST /api/auth/setup: the very first account, which owns
// the first organization and runs the install. Refused once anyone exists.
func (h *AuthHandler) Setup(w http.ResponseWriter, r *http.Request) {
	var in setupRequest
	if !decodeBody(w, r, &in) {
		return
	}
	email := auth.NormalizeEmail(in.Email)
	name, err := cleanName(in.Name)
	if err == nil {
		err = auth.ValidateEmail(email)
	}
	if err == nil {
		err = auth.ValidatePassword(in.Password)
	}
	orgName, orgErr := cleanName(in.OrgName)
	if err == nil && orgErr != nil {
		err = fmt.Errorf("organization %w", orgErr)
	}
	if err != nil {
		writeAuthErr(w, err)
		return
	}
	hash, err := auth.HashPassword(in.Password)
	if err != nil {
		writeAuthErr(w, err)
		return
	}
	ctx, cancel := timeout(r)
	defer cancel()
	user, org, err := h.db.SetupFirstOwner(ctx, email, name, hash, orgName, orgSlug(orgName))
	if err != nil {
		if errors.Is(err, db.ErrConflict) {
			http.Error(w, "this install is already set up; sign in instead", http.StatusConflict)
			return
		}
		writeAuthErr(w, err)
		return
	}
	if err := h.startSession(ctx, w, r, user); err != nil {
		writeAuthErr(w, err)
		return
	}
	_ = h.db.RecordAudit(ctx, db.AuditEntry{OrgID: org.ID, UserID: user.ID, Action: "install.setup", Target: email, IP: clientIP(r)})
	h.writeStatus(w, r, http.StatusCreated, &user)
}

// orgSlug derives an organization slug from its name.
func orgSlug(name string) string {
	s := projects.Slugify(name)
	if s == "" {
		return "org"
	}
	return s
}

type loginRequest struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

// Login handles POST /api/auth/login. Failures don't say whether the
// address exists, take about as long either way, and are rate limited per
// client address and email.
func (h *AuthHandler) Login(w http.ResponseWriter, r *http.Request) {
	var in loginRequest
	if !decodeBody(w, r, &in) {
		return
	}
	email := auth.NormalizeEmail(in.Email)
	key := clientIP(r) + "|" + email
	if !h.limiter.Allow(key) {
		http.Error(w, "too many failed sign-ins; try again in a few minutes", http.StatusTooManyRequests)
		return
	}
	ctx, cancel := timeout(r)
	defer cancel()

	user, hash, err := h.db.GetUserByEmail(ctx, email)
	switch {
	case err != nil && !errors.Is(err, db.ErrNotFound):
		writeAuthErr(w, err)
		return
	case err != nil || hash == "":
		auth.DummyPasswordCheck(in.Password)
		h.limiter.Fail(key)
		http.Error(w, "email or password is incorrect", http.StatusUnauthorized)
		return
	case !auth.VerifyPassword(hash, in.Password):
		h.limiter.Fail(key)
		_ = h.db.RecordAudit(ctx, db.AuditEntry{UserID: user.ID, Action: "auth.login_failed", Target: email, IP: clientIP(r)})
		http.Error(w, "email or password is incorrect", http.StatusUnauthorized)
		return
	}
	h.limiter.Succeed(key)
	if err := h.startSession(ctx, w, r, user); err != nil {
		writeAuthErr(w, err)
		return
	}
	_ = h.db.RecordAudit(ctx, db.AuditEntry{UserID: user.ID, Action: "auth.login", Target: email, IP: clientIP(r)})
	h.writeStatus(w, r, http.StatusOK, &user)
}

// Logout handles POST /api/auth/logout.
func (h *AuthHandler) Logout(w http.ResponseWriter, r *http.Request) {
	if id, ok := identityFrom(r.Context()); ok && id.SessionHash != "" {
		ctx, cancel := timeout(r)
		defer cancel()
		_ = h.db.DeleteSession(ctx, id.SessionHash)
	}
	h.clearCookie(w)
	w.WriteHeader(http.StatusNoContent)
}

// UpdateMe handles PATCH /api/auth/me: {"name"}.
func (h *AuthHandler) UpdateMe(w http.ResponseWriter, r *http.Request) {
	id, _ := identityFrom(r.Context())
	var in struct {
		Name string `json:"name"`
	}
	if !decodeBody(w, r, &in) {
		return
	}
	name, err := cleanName(in.Name)
	if err != nil {
		writeAuthErr(w, err)
		return
	}
	ctx, cancel := timeout(r)
	defer cancel()
	u, err := h.db.UpdateUserName(ctx, id.User.ID, name)
	if err != nil {
		writeAuthErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, u)
}

// ChangePassword handles POST /api/auth/password: {"currentPassword",
// "newPassword"}. Every other session of the user ends.
func (h *AuthHandler) ChangePassword(w http.ResponseWriter, r *http.Request) {
	id, _ := identityFrom(r.Context())
	var in struct {
		CurrentPassword string `json:"currentPassword"`
		NewPassword     string `json:"newPassword"`
	}
	if !decodeBody(w, r, &in) {
		return
	}
	if err := auth.ValidatePassword(in.NewPassword); err != nil {
		writeAuthErr(w, err)
		return
	}
	ctx, cancel := timeout(r)
	defer cancel()
	_, hash, err := h.db.GetUserByEmail(ctx, id.User.Email)
	if err != nil {
		writeAuthErr(w, err)
		return
	}
	if hash != "" && !auth.VerifyPassword(hash, in.CurrentPassword) {
		http.Error(w, "current password is incorrect", http.StatusBadRequest)
		return
	}
	newHash, err := auth.HashPassword(in.NewPassword)
	if err != nil {
		writeAuthErr(w, err)
		return
	}
	if err := h.db.SetPassword(ctx, id.User.ID, newHash, id.SessionHash); err != nil {
		writeAuthErr(w, err)
		return
	}
	_ = h.db.RecordAudit(ctx, db.AuditEntry{UserID: id.User.ID, Action: "auth.password_changed", Target: id.User.Email, IP: clientIP(r)})
	w.WriteHeader(http.StatusNoContent)
}

// ListTokens handles GET /api/auth/tokens.
func (h *AuthHandler) ListTokens(w http.ResponseWriter, r *http.Request) {
	id, _ := identityFrom(r.Context())
	ctx, cancel := timeout(r)
	defer cancel()
	list, err := h.db.ListAPITokens(ctx, id.User.ID)
	if err != nil {
		writeAuthErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

type createdToken struct {
	auth.APIToken
	// Token is shown once; only its hash is kept.
	Token string `json:"token"`
}

// CreateToken handles POST /api/auth/tokens: {"name", "expiresInDays"?}.
func (h *AuthHandler) CreateToken(w http.ResponseWriter, r *http.Request) {
	id, _ := identityFrom(r.Context())
	var in struct {
		Name          string `json:"name"`
		ExpiresInDays int    `json:"expiresInDays"`
	}
	if !decodeBody(w, r, &in) {
		return
	}
	name := strings.TrimSpace(in.Name)
	if name == "" || len([]rune(name)) > maxTokenNameLen {
		http.Error(w, fmt.Sprintf("token name is required, at most %d characters", maxTokenNameLen), http.StatusBadRequest)
		return
	}
	if in.ExpiresInDays < 0 || in.ExpiresInDays > 3650 {
		http.Error(w, "expiresInDays must be between 0 (never) and 3650", http.StatusBadRequest)
		return
	}
	var expires *time.Time
	if in.ExpiresInDays > 0 {
		t := time.Now().Add(time.Duration(in.ExpiresInDays) * 24 * time.Hour)
		expires = &t
	}
	plain, hash, err := auth.NewToken(auth.APITokenPrefix)
	if err != nil {
		writeAuthErr(w, err)
		return
	}
	ctx, cancel := timeout(r)
	defer cancel()
	tok, err := h.db.CreateAPIToken(ctx, id.User.ID, name, hash, plain[:12], expires)
	if err != nil {
		writeAuthErr(w, err)
		return
	}
	_ = h.db.RecordAudit(ctx, db.AuditEntry{UserID: id.User.ID, Action: "token.create", Target: name, IP: clientIP(r)})
	writeJSON(w, http.StatusCreated, createdToken{APIToken: tok, Token: plain})
}

// RevokeToken handles DELETE /api/auth/tokens/{id}.
func (h *AuthHandler) RevokeToken(w http.ResponseWriter, r *http.Request) {
	id, _ := identityFrom(r.Context())
	ctx, cancel := timeout(r)
	defer cancel()
	if err := h.db.RevokeAPIToken(ctx, id.User.ID, chi.URLParam(r, "id")); err != nil {
		writeAuthErr(w, err)
		return
	}
	_ = h.db.RecordAudit(ctx, db.AuditEntry{UserID: id.User.ID, Action: "token.revoke", Target: chi.URLParam(r, "id"), IP: clientIP(r)})
	w.WriteHeader(http.StatusNoContent)
}

type invitationInfo struct {
	auth.Invitation
	// AccountExists: the invited address already has an account, so the
	// invitee signs in rather than choosing a password.
	AccountExists bool `json:"accountExists"`
}

// GetInvitation handles GET /api/auth/invitations/{token}: what the
// invitation page shows before accepting.
func (h *AuthHandler) GetInvitation(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := timeout(r)
	defer cancel()
	inv, err := h.db.GetInvitation(ctx, auth.HashToken(chi.URLParam(r, "token")))
	if err != nil {
		http.Error(w, "this invitation link is invalid, used or expired", http.StatusNotFound)
		return
	}
	_, _, uerr := h.db.GetUserByEmail(ctx, inv.Email)
	writeJSON(w, http.StatusOK, invitationInfo{Invitation: inv, AccountExists: uerr == nil})
}

// AcceptInvitation handles POST /api/auth/invitations/{token}/accept.
// Signed in as the invited address: join. Not signed in and the address
// has no account: {"name", "password"} creates it, joins and signs in.
func (h *AuthHandler) AcceptInvitation(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := timeout(r)
	defer cancel()
	tokenHash := auth.HashToken(chi.URLParam(r, "token"))
	inv, err := h.db.GetInvitation(ctx, tokenHash)
	if err != nil {
		http.Error(w, "this invitation link is invalid, used or expired", http.StatusNotFound)
		return
	}

	if id, ok := identityFrom(r.Context()); ok {
		if !strings.EqualFold(id.User.Email, inv.Email) {
			http.Error(w, "this invitation is for "+inv.Email+"; sign out and open the link again", http.StatusForbidden)
			return
		}
		if _, err := h.db.AcceptInvitation(ctx, tokenHash, id.User.ID); err != nil {
			writeAuthErr(w, err)
			return
		}
		_ = h.db.RecordAudit(ctx, db.AuditEntry{OrgID: inv.OrgID, UserID: id.User.ID, Action: "member.join", Target: inv.Email, IP: clientIP(r)})
		h.writeStatus(w, r, http.StatusOK, &id.User)
		return
	}

	var in struct {
		Name     string `json:"name"`
		Password string `json:"password"`
	}
	if !decodeBody(w, r, &in) {
		return
	}
	if _, _, err := h.db.GetUserByEmail(ctx, inv.Email); err == nil {
		http.Error(w, "an account for "+inv.Email+" exists; sign in, then open the link again", http.StatusConflict)
		return
	}
	name, err := cleanName(in.Name)
	if err == nil {
		err = auth.ValidatePassword(in.Password)
	}
	if err != nil {
		writeAuthErr(w, err)
		return
	}
	hash, err := auth.HashPassword(in.Password)
	if err != nil {
		writeAuthErr(w, err)
		return
	}
	user, err := h.db.CreateUser(ctx, inv.Email, name, hash)
	if err != nil {
		writeAuthErr(w, err)
		return
	}
	if _, err := h.db.AcceptInvitation(ctx, tokenHash, user.ID); err != nil {
		writeAuthErr(w, err)
		return
	}
	if err := h.startSession(ctx, w, r, user); err != nil {
		writeAuthErr(w, err)
		return
	}
	_ = h.db.RecordAudit(ctx, db.AuditEntry{OrgID: inv.OrgID, UserID: user.ID, Action: "member.join", Target: inv.Email, IP: clientIP(r)})
	h.writeStatus(w, r, http.StatusOK, &user)
}

// CompletePasswordReset handles POST /api/auth/password-resets/{token}:
// {"password"}. The user is signed out everywhere and signs in again.
func (h *AuthHandler) CompletePasswordReset(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Password string `json:"password"`
	}
	if !decodeBody(w, r, &in) {
		return
	}
	if err := auth.ValidatePassword(in.Password); err != nil {
		writeAuthErr(w, err)
		return
	}
	hash, err := auth.HashPassword(in.Password)
	if err != nil {
		writeAuthErr(w, err)
		return
	}
	ctx, cancel := timeout(r)
	defer cancel()
	user, err := h.db.UsePasswordReset(ctx, auth.HashToken(chi.URLParam(r, "token")), hash)
	if err != nil {
		if errors.Is(err, db.ErrNotFound) {
			http.Error(w, "this reset link is invalid, used or expired", http.StatusNotFound)
			return
		}
		writeAuthErr(w, err)
		return
	}
	_ = h.db.RecordAudit(ctx, db.AuditEntry{UserID: user.ID, Action: "auth.password_reset", Target: user.Email, IP: clientIP(r)})
	w.WriteHeader(http.StatusNoContent)
}

// Resources the gateway guards with Check, and whether each is for instance
// admins only. Jupyter runs arbitrary code next to the data. MLflow knows
// nothing of projects: its UI and API read, change and delete every
// organization's runs. Members see their own project's runs in the ML
// Workbench, which goes through the control-plane.
var checkResources = map[string]bool{"jupyter": true, "mlflow": true, "grafana": false, "prometheus": false}

// Check handles GET /api/auth/check?resource=: the gateway's forward-auth
// probe before proxying an embedded tool. 200 lets the request through,
// 401 means sign in, 403 means not for you.
func (h *AuthHandler) Check(w http.ResponseWriter, r *http.Request) {
	resource := r.URL.Query().Get("resource")
	adminOnly, known := checkResources[resource]
	if !known {
		http.Error(w, "unknown resource", http.StatusBadRequest)
		return
	}
	id, ok := identityFrom(r.Context())
	if !ok {
		http.Error(w, "sign in required", http.StatusUnauthorized)
		return
	}
	if adminOnly && !id.User.IsInstanceAdmin {
		http.Error(w, resource+" is for instance admins", http.StatusForbidden)
		return
	}
	w.Header().Set("X-OpenScale-User", id.User.Email)
	w.WriteHeader(http.StatusOK)
}
