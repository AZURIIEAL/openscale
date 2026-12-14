// Package auth holds the pure rules of identity: roles and what each may do,
// password hashing and policy, opaque tokens, email normalisation, the
// same-origin check for cookie-authenticated writes and login rate limiting.
// No I/O: internal/db stores users and sessions, internal/api enforces.
package auth

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"golang.org/x/crypto/argon2"
)

// ErrInvalid wraps every validation failure; handlers map it to 400.
var ErrInvalid = errors.New("invalid")

// Role is a member's role in an organization. It applies to every project
// the organization owns.
type Role string

const (
	RoleOwner  Role = "owner"
	RoleAdmin  Role = "admin"
	RoleEditor Role = "editor"
	RoleViewer Role = "viewer"
)

// Roles lists every role, most powerful first.
var Roles = []Role{RoleOwner, RoleAdmin, RoleEditor, RoleViewer}

func ParseRole(s string) (Role, error) {
	for _, r := range Roles {
		if string(r) == s {
			return r, nil
		}
	}
	return "", fmt.Errorf("role %q must be one of owner, admin, editor, viewer: %w", s, ErrInvalid)
}

func (r Role) rank() int {
	switch r {
	case RoleOwner:
		return 4
	case RoleAdmin:
		return 3
	case RoleEditor:
		return 2
	case RoleViewer:
		return 1
	}
	return 0
}

// Action is something a member may try to do.
type Action string

const (
	// ActRead: see projects, datasets, runs, dashboards; run read-only SQL.
	ActRead Action = "read"
	// ActWrite: change a project's data and definitions, run and stop jobs.
	ActWrite Action = "write"
	// ActCreateProject: create or import a project in the organization.
	ActCreateProject Action = "create_project"
	// ActAdminProject: archive a project.
	ActAdminProject Action = "admin_project"
	// ActManageMembers: invite, remove and change the role of members.
	ActManageMembers Action = "manage_members"
	// ActManageOrg: rename or delete the organization, manage owners.
	ActManageOrg Action = "manage_org"
)

var minRole = map[Action]Role{
	ActRead:          RoleViewer,
	ActWrite:         RoleEditor,
	ActCreateProject: RoleEditor,
	ActAdminProject:  RoleAdmin,
	ActManageMembers: RoleAdmin,
	ActManageOrg:     RoleOwner,
}

// Allowed reports whether role may perform action.
func Allowed(role Role, action Action) bool {
	need, ok := minRole[action]
	return ok && role.rank() > 0 && role.rank() >= need.rank()
}

// CanChangeMember reports whether actor may move a member from role `from`
// to role `to` (or remove them, with to == from). Owners manage anyone;
// admins manage everyone below owner and may grant admin, never owner.
func CanChangeMember(actor, from, to Role) bool {
	if !Allowed(actor, ActManageMembers) {
		return false
	}
	if actor == RoleOwner {
		return true
	}
	return from != RoleOwner && to != RoleOwner
}

// --- passwords ---

const (
	minPasswordLen = 10
	maxPasswordLen = 256

	argonTime    = 3
	argonMemory  = 64 * 1024 // KiB
	argonThreads = 2
	argonKeyLen  = 32
	argonSaltLen = 16
)

// ValidatePassword applies the password policy: 10 to 256 characters, not
// all digits.
func ValidatePassword(pw string) error {
	n := utf8.RuneCountInString(pw)
	if n < minPasswordLen {
		return fmt.Errorf("password must be at least %d characters: %w", minPasswordLen, ErrInvalid)
	}
	if n > maxPasswordLen {
		return fmt.Errorf("password must be at most %d characters: %w", maxPasswordLen, ErrInvalid)
	}
	if strings.Trim(pw, "0123456789") == "" {
		return fmt.Errorf("password must not be only digits: %w", ErrInvalid)
	}
	return nil
}

// HashPassword returns an encoded argon2id hash
// ($argon2id$v=19$m=...,t=...,p=...$salt$key) with a random salt.
func HashPassword(pw string) (string, error) {
	salt := make([]byte, argonSaltLen)
	if _, err := rand.Read(salt); err != nil {
		return "", fmt.Errorf("auth: salt: %w", err)
	}
	key := argon2.IDKey([]byte(pw), salt, argonTime, argonMemory, argonThreads, argonKeyLen)
	b64 := base64.RawStdEncoding
	return fmt.Sprintf("$argon2id$v=%d$m=%d,t=%d,p=%d$%s$%s",
		argon2.Version, argonMemory, argonTime, argonThreads, b64.EncodeToString(salt), b64.EncodeToString(key)), nil
}

// VerifyPassword reports whether pw matches the encoded hash, in constant
// time. A malformed hash never matches.
func VerifyPassword(encoded, pw string) bool {
	parts := strings.Split(encoded, "$")
	if len(parts) != 6 || parts[1] != "argon2id" {
		return false
	}
	var version int
	if _, err := fmt.Sscanf(parts[2], "v=%d", &version); err != nil || version != argon2.Version {
		return false
	}
	var memory, iterations uint32
	var threads uint8
	if _, err := fmt.Sscanf(parts[3], "m=%d,t=%d,p=%d", &memory, &iterations, &threads); err != nil {
		return false
	}
	b64 := base64.RawStdEncoding
	salt, err := b64.DecodeString(parts[4])
	if err != nil {
		return false
	}
	want, err := b64.DecodeString(parts[5])
	if err != nil || len(want) == 0 {
		return false
	}
	got := argon2.IDKey([]byte(pw), salt, iterations, memory, threads, uint32(len(want)))
	return subtle.ConstantTimeCompare(got, want) == 1
}

// DummyPasswordCheck spends about as long as VerifyPassword, so a login for
// an unknown email takes as long as one with a wrong password.
func DummyPasswordCheck(pw string) {
	_ = argon2.IDKey([]byte(pw), []byte("openscale-dummy!"), argonTime, argonMemory, argonThreads, argonKeyLen)
}

// --- emails ---

// NormalizeEmail trims and lowercases an address; emails are compared in
// this form everywhere.
func NormalizeEmail(email string) string {
	return strings.ToLower(strings.TrimSpace(email))
}

// ValidateEmail is a deliberately loose shape check (local@domain.tld); the
// only real proof of an address is a message reaching it.
func ValidateEmail(email string) error {
	bad := fmt.Errorf("email %q is not a valid address: %w", email, ErrInvalid)
	if email == "" || len(email) > 254 || strings.ContainsAny(email, " \t\r\n") {
		return bad
	}
	local, domain, ok := strings.Cut(email, "@")
	if !ok || local == "" || strings.Contains(domain, "@") {
		return bad
	}
	dot := strings.LastIndex(domain, ".")
	if dot <= 0 || dot == len(domain)-1 {
		return bad
	}
	return nil
}

// --- tokens ---

const (
	// SessionTokenPrefix marks browser session tokens (the cookie value).
	SessionTokenPrefix = "oss_"
	// APITokenPrefix marks personal API tokens (Authorization: Bearer).
	APITokenPrefix = "osk_"
	// LinkTokenPrefix marks one-time invitation and password-reset links.
	LinkTokenPrefix = "osl_"
)

// NewToken returns a random token carrying prefix, and the hash to store.
// Only the hash is ever persisted, so a database leak exposes no usable
// session, API or link token.
func NewToken(prefix string) (plain, hash string, err error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", "", fmt.Errorf("auth: token: %w", err)
	}
	plain = prefix + base64.RawURLEncoding.EncodeToString(b)
	return plain, HashToken(plain), nil
}

// HashToken is the stored form of a token: hex sha256. Tokens carry 256
// random bits, so a fast hash is enough (unlike passwords).
func HashToken(plain string) string {
	sum := sha256.Sum256([]byte(plain))
	return hex.EncodeToString(sum[:])
}

// IsAPIToken reports whether a bearer token is a personal API token.
func IsAPIToken(token string) bool { return strings.HasPrefix(token, APITokenPrefix) }

// --- same origin ---

// SameOrigin reports whether a cookie-authenticated request with the given
// Origin header may change state: no Origin (not a cross-site browser
// request), an Origin naming the request's own host, or one of allowed
// (the configured frontend origins). SameSite=Lax cookies already stop most
// cross-site writes; this closes the rest.
func SameOrigin(origin, host string, allowed []string) bool {
	if origin == "" {
		return true
	}
	for _, a := range allowed {
		if strings.EqualFold(strings.TrimRight(a, "/"), origin) {
			return true
		}
	}
	u, err := url.Parse(origin)
	if err != nil || u.Host == "" {
		return false
	}
	return strings.EqualFold(u.Host, host)
}

// --- login rate limiting ---

// LoginLimiter locks a key (client IP plus email) out after max failed
// attempts within window, until the window has passed since the first of
// them. In memory: one control-plane process (see the orchestrator's note).
type LoginLimiter struct {
	max    int
	window time.Duration
	now    func() time.Time

	mu       sync.Mutex
	failures map[string][]time.Time
}

func NewLoginLimiter(max int, window time.Duration, now func() time.Time) *LoginLimiter {
	if now == nil {
		now = time.Now
	}
	return &LoginLimiter{max: max, window: window, now: now, failures: map[string][]time.Time{}}
}

func (l *LoginLimiter) recent(key string) []time.Time {
	cutoff := l.now().Add(-l.window)
	kept := l.failures[key][:0]
	for _, t := range l.failures[key] {
		if t.After(cutoff) {
			kept = append(kept, t)
		}
	}
	if len(kept) == 0 {
		delete(l.failures, key)
		return nil
	}
	l.failures[key] = kept
	return kept
}

// Allow reports whether key may try to log in now.
func (l *LoginLimiter) Allow(key string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	return len(l.recent(key)) < l.max
}

// Fail records a failed attempt.
func (l *LoginLimiter) Fail(key string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.failures[key] = append(l.recent(key), l.now())
}

// Succeed clears key's failures.
func (l *LoginLimiter) Succeed(key string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.failures, key)
}
