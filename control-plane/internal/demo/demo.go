// Package demo describes the demo install: which organizations exist, who
// belongs to them with which role, and which samples each starts with. It
// is pure; the API seeds a fresh database from a Plan when the install runs
// in demo mode (OPENSCALE_DEMO=true).
package demo

import (
	"fmt"
	"slices"
	"sort"

	"github.com/AZURIIEAL/openscale/control-plane/internal/auth"
)

// Org is one demo organization.
type Org struct {
	Key  string
	Name string
	// Samples are the sample keys (internal/samples) its projects start from.
	Samples []string
}

// Account is one demo user and their role in each organization (by key).
type Account struct {
	Email string
	Name  string
	Roles map[string]auth.Role
}

// Plan is the whole demo.
type Plan struct {
	Orgs     []Org
	Accounts []Account
}

// DefaultPlan is the shipped demo: Acme Analytics, with one person per
// role and three projects, and Northwind Research, a second organization
// only some of them belong to, to show that organizations are separate.
func DefaultPlan() Plan {
	return Plan{
		Orgs: []Org{
			{Key: "acme", Name: "Acme Analytics", Samples: []string{"world_emissions", "gapminder", "nyc_taxi"}},
			{Key: "northwind", Name: "Northwind Research", Samples: []string{"penguins"}},
		},
		Accounts: []Account{
			{Email: "owner@acme.example", Name: "Avery Owner", Roles: map[string]auth.Role{"acme": auth.RoleOwner, "northwind": auth.RoleEditor}},
			{Email: "admin@acme.example", Name: "Sam Admin", Roles: map[string]auth.Role{"acme": auth.RoleAdmin}},
			{Email: "editor@acme.example", Name: "Jordan Editor", Roles: map[string]auth.Role{"acme": auth.RoleEditor, "northwind": auth.RoleViewer}},
			{Email: "viewer@acme.example", Name: "Riley Viewer", Roles: map[string]auth.Role{"acme": auth.RoleViewer}},
			{Email: "lead@northwind.example", Name: "Noor Lead", Roles: map[string]auth.Role{"northwind": auth.RoleOwner}},
		},
	}
}

// Validate checks the plan against the sample keys that exist: known
// samples and organizations, valid unique emails, an owner everywhere.
func (p Plan) Validate(sampleKeys []string) error {
	orgs := map[string]bool{}
	for _, o := range p.Orgs {
		if o.Key == "" || o.Name == "" || orgs[o.Key] {
			return fmt.Errorf("demo: organization %q needs a unique key and a name", o.Key)
		}
		orgs[o.Key] = true
		for _, s := range o.Samples {
			if !slices.Contains(sampleKeys, s) {
				return fmt.Errorf("demo: organization %s: unknown sample %q", o.Key, s)
			}
		}
	}
	emails := map[string]bool{}
	owners := map[string]bool{}
	for _, a := range p.Accounts {
		if err := auth.ValidateEmail(a.Email); err != nil {
			return fmt.Errorf("demo: account %q: %w", a.Email, err)
		}
		if emails[a.Email] {
			return fmt.Errorf("demo: account %s listed twice", a.Email)
		}
		emails[a.Email] = true
		if len(a.Roles) == 0 {
			return fmt.Errorf("demo: account %s belongs to no organization", a.Email)
		}
		for org, role := range a.Roles {
			if !orgs[org] {
				return fmt.Errorf("demo: account %s: unknown organization %q", a.Email, org)
			}
			if _, err := auth.ParseRole(string(role)); err != nil {
				return fmt.Errorf("demo: account %s: %w", a.Email, err)
			}
			if role == auth.RoleOwner {
				owners[org] = true
			}
		}
	}
	for _, o := range p.Orgs {
		if !owners[o.Key] {
			return fmt.Errorf("demo: organization %s has no owner", o.Key)
		}
	}
	return nil
}

// Shown is an account as the sign-in screen lists it.
type Shown struct {
	Email string    `json:"email"`
	Name  string    `json:"name"`
	Role  auth.Role `json:"role"`
	// Org describes where the role applies, e.g. "Acme Analytics (+1 more)".
	Org string `json:"org"`
}

// Display lists the accounts for the sign-in screen: each with its role in
// the first organization it belongs to (in plan order), highest role first.
func (p Plan) Display() []Shown {
	out := make([]Shown, 0, len(p.Accounts))
	for _, a := range p.Accounts {
		for _, o := range p.Orgs {
			role, ok := a.Roles[o.Key]
			if !ok {
				continue
			}
			org := o.Name
			if n := len(a.Roles) - 1; n > 0 {
				org = fmt.Sprintf("%s (+%d more)", o.Name, n)
			}
			out = append(out, Shown{Email: a.Email, Name: a.Name, Role: role, Org: org})
			break
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return rank(out[i].Role) > rank(out[j].Role) })
	return out
}

func rank(r auth.Role) int {
	return len(auth.Roles) - slices.Index(auth.Roles, r)
}
