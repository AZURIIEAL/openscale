package auth

import (
	"errors"
	"strings"
	"testing"
	"time"
)

func TestParseRole(t *testing.T) {
	for _, r := range []string{"owner", "admin", "editor", "viewer"} {
		if got, err := ParseRole(r); err != nil || string(got) != r {
			t.Errorf("ParseRole(%q) = %q, %v", r, got, err)
		}
	}
	for _, bad := range []string{"", "Owner", "root", "member"} {
		if _, err := ParseRole(bad); !errors.Is(err, ErrInvalid) {
			t.Errorf("ParseRole(%q) should be invalid, got %v", bad, err)
		}
	}
}

func TestPermissions(t *testing.T) {
	cases := []struct {
		role    Role
		allowed []Action
		denied  []Action
	}{
		{RoleViewer, []Action{ActRead}, []Action{ActWrite, ActCreateProject, ActAdminProject, ActManageMembers, ActManageOrg}},
		{RoleEditor, []Action{ActRead, ActWrite, ActCreateProject}, []Action{ActAdminProject, ActManageMembers, ActManageOrg}},
		{RoleAdmin, []Action{ActRead, ActWrite, ActCreateProject, ActAdminProject, ActManageMembers}, []Action{ActManageOrg}},
		{RoleOwner, []Action{ActRead, ActWrite, ActCreateProject, ActAdminProject, ActManageMembers, ActManageOrg}, nil},
	}
	for _, c := range cases {
		for _, a := range c.allowed {
			if !Allowed(c.role, a) {
				t.Errorf("%s should be allowed %s", c.role, a)
			}
		}
		for _, a := range c.denied {
			if Allowed(c.role, a) {
				t.Errorf("%s should not be allowed %s", c.role, a)
			}
		}
	}
	if Allowed(Role(""), ActRead) {
		t.Error("no role means no access")
	}
}

func TestCanChangeMember(t *testing.T) {
	// Owners manage anyone; admins manage editors and viewers (and may make
	// someone an admin), never owners; nobody below admin manages members.
	cases := []struct {
		actor, from, to Role
		want            bool
	}{
		{RoleOwner, RoleViewer, RoleOwner, true},
		{RoleOwner, RoleOwner, RoleAdmin, true},
		{RoleAdmin, RoleViewer, RoleEditor, true},
		{RoleAdmin, RoleEditor, RoleAdmin, true},
		{RoleAdmin, RoleViewer, RoleOwner, false},
		{RoleAdmin, RoleOwner, RoleViewer, false},
		{RoleEditor, RoleViewer, RoleEditor, false},
	}
	for _, c := range cases {
		if got := CanChangeMember(c.actor, c.from, c.to); got != c.want {
			t.Errorf("CanChangeMember(%s, %s -> %s) = %v, want %v", c.actor, c.from, c.to, got, c.want)
		}
	}
}

func TestPasswordHashRoundTrip(t *testing.T) {
	hash, err := HashPassword("correct horse battery")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(hash, "$argon2id$") {
		t.Errorf("hash should be an encoded argon2id string, got %q", hash)
	}
	if !VerifyPassword(hash, "correct horse battery") {
		t.Error("the right password should verify")
	}
	if VerifyPassword(hash, "correct horse batterY") {
		t.Error("a wrong password must not verify")
	}
	again, _ := HashPassword("correct horse battery")
	if again == hash {
		t.Error("two hashes of one password must differ (random salt)")
	}
	if VerifyPassword("not a hash", "x") || VerifyPassword("", "") {
		t.Error("malformed hashes never verify")
	}
}

func TestValidatePassword(t *testing.T) {
	if err := ValidatePassword("long enough pw"); err != nil {
		t.Errorf("a 14-character password is fine: %v", err)
	}
	for _, bad := range []string{"", "short", "123456789", strings.Repeat("a", 257)} {
		if err := ValidatePassword(bad); !errors.Is(err, ErrInvalid) {
			t.Errorf("ValidatePassword(%q) should be invalid", bad)
		}
	}
}

func TestEmail(t *testing.T) {
	if got := NormalizeEmail("  Ada@Example.COM "); got != "ada@example.com" {
		t.Errorf("NormalizeEmail = %q", got)
	}
	for _, ok := range []string{"a@b.co", "first.last+tag@sub.example.org"} {
		if err := ValidateEmail(ok); err != nil {
			t.Errorf("%q should be valid: %v", ok, err)
		}
	}
	for _, bad := range []string{"", "no-at", "a@b", "@b.co", "a@@b.co", "a b@c.co", strings.Repeat("a", 250) + "@b.co"} {
		if err := ValidateEmail(bad); !errors.Is(err, ErrInvalid) {
			t.Errorf("%q should be invalid", bad)
		}
	}
}

func TestTokens(t *testing.T) {
	plain, hash, err := NewToken(SessionTokenPrefix)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(plain, SessionTokenPrefix) || len(plain) < 40 {
		t.Errorf("token %q should carry its prefix and 32 random bytes", plain)
	}
	if HashToken(plain) != hash || len(hash) != 64 {
		t.Errorf("hash should be the hex sha256 of the token")
	}
	other, _, _ := NewToken(SessionTokenPrefix)
	if other == plain {
		t.Error("tokens must be random")
	}
	api, _, _ := NewToken(APITokenPrefix)
	if !IsAPIToken(api) || IsAPIToken(plain) {
		t.Error("API tokens are recognisable by their prefix")
	}
}

func TestSameOrigin(t *testing.T) {
	allowed := []string{"http://localhost:5173"}
	cases := []struct {
		origin, host string
		want         bool
	}{
		{"", "anything", true}, // no Origin header: not a browser cross-site request
		{"http://localhost:5173", "control-plane:8080", true},
		{"https://data.example.com", "data.example.com", true},
		{"http://data.example.com:8443", "data.example.com:8443", true},
		{"https://evil.example", "data.example.com", false},
		{"null", "data.example.com", false},
	}
	for _, c := range cases {
		if got := SameOrigin(c.origin, c.host, allowed); got != c.want {
			t.Errorf("SameOrigin(%q, %q) = %v, want %v", c.origin, c.host, got, c.want)
		}
	}
}

func TestLoginLimiter(t *testing.T) {
	now := time.Date(2026, 12, 15, 9, 0, 0, 0, time.UTC)
	l := NewLoginLimiter(3, 10*time.Minute, func() time.Time { return now })

	for i := 0; i < 3; i++ {
		if !l.Allow("ip|ada@example.com") {
			t.Fatalf("attempt %d should be allowed", i+1)
		}
		l.Fail("ip|ada@example.com")
	}
	if l.Allow("ip|ada@example.com") {
		t.Error("after 3 failures the key is locked out")
	}
	if !l.Allow("ip|bob@example.com") {
		t.Error("other keys are unaffected")
	}
	now = now.Add(11 * time.Minute)
	if !l.Allow("ip|ada@example.com") {
		t.Error("the window passes")
	}
	l.Fail("ip|ada@example.com")
	l.Succeed("ip|ada@example.com")
	for i := 0; i < 3; i++ {
		if !l.Allow("ip|ada@example.com") {
			t.Fatal("a success clears earlier failures")
		}
		l.Fail("ip|ada@example.com")
	}
}
