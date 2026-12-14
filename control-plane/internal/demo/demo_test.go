package demo

import (
	"strings"
	"testing"

	"github.com/AZURIIEAL/openscale/control-plane/internal/auth"
)

var shipped = []string{"nyc_taxi", "world_emissions", "gapminder", "penguins"}

func TestDefaultPlanIsValid(t *testing.T) {
	if err := DefaultPlan().Validate(shipped); err != nil {
		t.Fatal(err)
	}
}

func TestDefaultPlanHasOneAccountPerRoleInTheMainOrg(t *testing.T) {
	p := DefaultPlan()
	main := p.Orgs[0].Key
	seen := map[auth.Role]int{}
	for _, a := range p.Accounts {
		if r, ok := a.Roles[main]; ok {
			seen[r]++
		}
	}
	for _, r := range auth.Roles {
		if seen[r] != 1 {
			t.Errorf("role %s: %d accounts in %s, want 1", r, seen[r], main)
		}
	}
}

func TestDefaultPlanShowsTwoOrganizations(t *testing.T) {
	p := DefaultPlan()
	if len(p.Orgs) < 2 {
		t.Fatalf("orgs = %d; the demo shows that organizations are separate", len(p.Orgs))
	}
	// Someone sees both, and someone sees only the main one.
	var both, onlyMain bool
	for _, a := range p.Accounts {
		_, inSecond := a.Roles[p.Orgs[1].Key]
		both = both || len(a.Roles) >= 2
		onlyMain = onlyMain || (!inSecond && len(a.Roles) == 1)
	}
	if !both || !onlyMain {
		t.Errorf("both=%v onlyMain=%v", both, onlyMain)
	}
}

func TestValidateCatchesMistakes(t *testing.T) {
	cases := map[string]func(*Plan){
		"unknown sample": func(p *Plan) { p.Orgs[0].Samples = append(p.Orgs[0].Samples, "nope") },
		"no owner": func(p *Plan) {
			for i := range p.Accounts {
				for k, r := range p.Accounts[i].Roles {
					if r == auth.RoleOwner {
						p.Accounts[i].Roles[k] = auth.RoleAdmin
					}
				}
			}
		},
		"duplicate email": func(p *Plan) { p.Accounts[1].Email = p.Accounts[0].Email },
		"unknown org":     func(p *Plan) { p.Accounts[0].Roles["nope"] = auth.RoleViewer },
		"bad email":       func(p *Plan) { p.Accounts[0].Email = "nope" },
	}
	for name, mutate := range cases {
		p := DefaultPlan()
		mutate(&p)
		if err := p.Validate(shipped); err == nil {
			t.Errorf("%s: want an error", name)
		}
	}
}

func TestAccountsForDisplay(t *testing.T) {
	p := DefaultPlan()
	list := p.Display()
	if len(list) != len(p.Accounts) {
		t.Fatalf("display = %d accounts", len(list))
	}
	if list[0].Role != auth.RoleOwner || !strings.Contains(list[0].Org, p.Orgs[0].Name) {
		t.Errorf("first shown = %+v; owners first, with their main organization", list[0])
	}
	for i := 1; i < len(list); i++ {
		if rank(list[i-1].Role) < rank(list[i].Role) {
			t.Errorf("not ordered by role: %+v", list)
		}
	}
}
