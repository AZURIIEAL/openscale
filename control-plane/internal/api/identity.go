package api

import (
	"context"
	"errors"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/AZURIIEAL/openscale/control-plane/internal/auth"
	"github.com/AZURIIEAL/openscale/control-plane/internal/db"
	"github.com/AZURIIEAL/openscale/control-plane/internal/sso"
)

// SessionCookie holds the browser's session token.
const SessionCookie = "openscale_session"

// AuthConfig is how the install treats sign-in.
type AuthConfig struct {
	// CookieSecure marks the session cookie Secure (HTTPS deployments).
	CookieSecure bool
	// SessionTTL is how long a browser session lasts.
	SessionTTL time.Duration
	// InfraControls lets instance admins start, stop and restart containers
	// from the Infrastructure screen. Hosted installs turn it off.
	InfraControls bool
	// AllowOrgCreation lets any signed-in user create organizations.
	AllowOrgCreation bool
	// Demo, when set, makes this a shared public demo (see DemoConfig).
	Demo *DemoConfig
	// AllowSignup lets people create their own account (and organization)
	// instead of waiting for an invitation. Never in a demo.
	AllowSignup bool
	// License is how license keys are checked (seats for editors and up).
	License LicenseConfig
	// SSO lists the outside sign-in providers (GitHub, Google) set up.
	SSO []sso.Provider
	// PublicURL is the install's address as browsers reach it, for
	// providers' callbacks; empty means the address of the request.
	PublicURL string
}

// infraAllowed is whether container controls are on: never in a demo.
func (c AuthConfig) infraAllowed() bool { return c.InfraControls && c.Demo == nil }

// signupAllowed is whether people may sign themselves up: never in a demo.
func (c AuthConfig) signupAllowed() bool { return c.AllowSignup && c.Demo == nil }

// identity is who a request acts as.
type identity struct {
	User auth.User
	// SessionHash is the hash of the session cookie, "" for API tokens.
	SessionHash string
	// ViaToken is true for Authorization: Bearer requests.
	ViaToken bool
}

type identityCtxKey struct{}
type roleCtxKey struct{}

func identityFrom(ctx context.Context) (identity, bool) {
	id, ok := ctx.Value(identityCtxKey{}).(identity)
	return id, ok
}

// RoleFromContext is the caller's role in the current project's (or
// organization's) organization, set by the project and org middlewares.
func RoleFromContext(ctx context.Context) auth.Role {
	r, _ := ctx.Value(roleCtxKey{}).(auth.Role)
	return r
}

func withRole(r *http.Request, role auth.Role) *http.Request {
	return r.WithContext(context.WithValue(r.Context(), roleCtxKey{}, role))
}

// authenticator resolves the caller from the session cookie or a bearer
// token, and refuses cookie-borne writes from another origin.
type authenticator struct {
	db             *db.DB
	allowedOrigins []string
}

func (a authenticator) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
		defer cancel()

		if bearer, ok := bearerToken(r); ok {
			if !auth.IsAPIToken(bearer) {
				http.Error(w, "unknown token type", http.StatusUnauthorized)
				return
			}
			u, err := a.db.APITokenUser(ctx, auth.HashToken(bearer))
			if err != nil {
				http.Error(w, "invalid or revoked token", http.StatusUnauthorized)
				return
			}
			next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), identityCtxKey{}, identity{User: u, ViaToken: true})))
			return
		}

		// Cookies ride along on cross-site requests; refuse state changes
		// whose Origin is neither this host nor the configured frontend.
		if !isSafeMethod(r.Method) && !auth.SameOrigin(r.Header.Get("Origin"), r.Host, a.allowedOrigins) {
			http.Error(w, "cross-site request refused", http.StatusForbidden)
			return
		}

		if c, err := r.Cookie(SessionCookie); err == nil && c.Value != "" {
			hash := auth.HashToken(c.Value)
			if u, err := a.db.SessionUser(ctx, hash); err == nil {
				r = r.WithContext(context.WithValue(r.Context(), identityCtxKey{}, identity{User: u, SessionHash: hash}))
			}
		}
		next.ServeHTTP(w, r)
	})
}

func bearerToken(r *http.Request) (string, bool) {
	h := r.Header.Get("Authorization")
	if len(h) > 7 && strings.EqualFold(h[:7], "bearer ") {
		return strings.TrimSpace(h[7:]), true
	}
	return "", false
}

func isSafeMethod(m string) bool {
	return m == http.MethodGet || m == http.MethodHead || m == http.MethodOptions
}

// requireUser answers 401 unless the request is signed in.
func requireUser(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if _, ok := identityFrom(r.Context()); !ok {
			http.Error(w, "sign in required", http.StatusUnauthorized)
			return
		}
		next.ServeHTTP(w, r)
	})
}

// require answers 403 unless the caller's role (set by the project or
// org middleware) allows action.
func require(action auth.Action) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if !auth.Allowed(RoleFromContext(r.Context()), action) {
				http.Error(w, "your role doesn't allow this", http.StatusForbidden)
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

// requireInstanceAdmin answers 403 unless the caller runs the install.
func requireInstanceAdmin(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id, _ := identityFrom(r.Context())
		if !id.User.IsInstanceAdmin {
			http.Error(w, "only an instance admin can do this", http.StatusForbidden)
			return
		}
		next.ServeHTTP(w, r)
	})
}

// requireSession answers 403 to API tokens: for secrets that a token left in
// a notebook or a script must not be able to read.
func requireSession(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if id, _ := identityFrom(r.Context()); id.ViaToken {
			http.Error(w, "sign in with a browser to do this; API tokens can't", http.StatusForbidden)
			return
		}
		next.ServeHTTP(w, r)
	})
}

// forwardedFor sets RemoteAddr to the browser's address when the request
// came through our own gateway. chi's RealIP isn't used because it believes
// True-Client-IP, X-Real-IP and the first X-Forwarded-For entry, which any
// client can send: a new made-up address per guess walked straight past the
// sign-in limiter.
func forwardedFor(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if xff := r.Header.Values("X-Forwarded-For"); len(xff) > 0 {
			r.RemoteAddr = forwardedClient(r.RemoteAddr, xff[len(xff)-1])
		}
		next.ServeHTTP(w, r)
	})
}

// forwardedClient is the client's address given the connection's peer and
// its X-Forwarded-For. Only the last entry counts, the one the nearest
// proxy wrote, and only from a peer on a private network, where the gateway
// is.
func forwardedClient(peer, xff string) string {
	host, _, err := net.SplitHostPort(peer)
	if err != nil {
		host = peer
	}
	ip := net.ParseIP(host)
	if ip == nil || !(ip.IsPrivate() || ip.IsLoopback()) {
		return host
	}
	last := strings.TrimSpace(xff[strings.LastIndex(xff, ",")+1:])
	if net.ParseIP(last) == nil {
		return host
	}
	return last
}

// clientIP is the caller's address without its port (forwardedFor has
// already applied the gateway's X-Forwarded-For).
func clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

// audit records an entry, never failing the request over it.
func audit(ctx context.Context, d *db.DB, r *http.Request, orgID, action, target string, details map[string]any) {
	id, _ := identityFrom(r.Context())
	_ = d.RecordAudit(ctx, db.AuditEntry{
		OrgID: orgID, UserID: id.User.ID, Action: action, Target: target, Details: details, IP: clientIP(r),
	})
}

// writeAuthErr maps identity errors to statuses.
func writeAuthErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, auth.ErrInvalid):
		http.Error(w, err.Error(), http.StatusBadRequest)
	case errors.Is(err, db.ErrNotFound):
		http.Error(w, "not found", http.StatusNotFound)
	case errors.Is(err, db.ErrLastOwner):
		http.Error(w, "an organization needs at least one owner", http.StatusConflict)
	case errors.Is(err, db.ErrConflict):
		http.Error(w, "already exists", http.StatusConflict)
	default:
		http.Error(w, err.Error(), http.StatusInternalServerError)
	}
}
