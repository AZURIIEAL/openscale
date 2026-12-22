package api

import (
	"context"
	"fmt"
	"net/http"
	"testing"

	"github.com/AZURIIEAL/openscale/control-plane/internal/health"
)

// The sign-in limiter counts per client address, so a client must not be
// able to pick a new address for every guess.
func TestLoginLimitIgnoresAddressesTheClientClaims(t *testing.T) {
	srv := testServer(t)
	setupOwner(t, srv)
	anon := newClient(t, srv)
	try := func(i int, password string) int {
		ip := fmt.Sprintf("203.0.113.%d", i)
		code, _ := anon.do("POST", "/api/auth/login", map[string]string{"email": "ada@example.com", "password": password},
			// The gateway appends the address it saw to X-Forwarded-For;
			// everything before that, and the other headers, is the client's.
			"X-Forwarded-For", ip+", 198.51.100.7", "X-Real-IP", ip, "True-Client-IP", ip)
		return code
	}
	for i := 0; i < 5; i++ {
		if code := try(i, "wrong password"); code != http.StatusUnauthorized {
			t.Fatalf("attempt %d: %d", i, code)
		}
	}
	if code := try(99, ownerPassword); code != http.StatusTooManyRequests {
		t.Fatalf("after five failures from new claimed addresses: %d, want 429", code)
	}
}

func TestForwardedClient(t *testing.T) {
	for _, tc := range []struct{ peer, xff, want string }{
		{"172.18.0.5:4000", "198.51.100.7", "198.51.100.7"},           // the gateway
		{"172.18.0.5:4000", "10.9.9.9, 198.51.100.7", "198.51.100.7"}, // the client's own entry is ignored
		{"172.18.0.5:4000", "", "172.18.0.5"},                         // straight from the network
		{"172.18.0.5:4000", "garbage", "172.18.0.5"},                  // not an address
		{"203.0.113.9:4000", "198.51.100.7", "203.0.113.9"},           // not a proxy of ours
		{"[2001:db8::1]:4000", "198.51.100.7", "2001:db8::1"},         // same, IPv6
		{"127.0.0.1:4000", "2001:db8::2", "2001:db8::2"},              // IPv6 client
	} {
		if got := forwardedClient(tc.peer, tc.xff); got != tc.want {
			t.Errorf("forwardedClient(%q, %q) = %q, want %q", tc.peer, tc.xff, got, tc.want)
		}
	}
}

func TestJobControlStaysInsideTheProject(t *testing.T) {
	d, srv := testServerDB(t)
	owner, orgID := setupOwner(t, srv)
	type proj struct {
		ID string `json:"id"`
	}
	mine := decode[proj](t, owner.mustDo(http.StatusCreated, "POST", "/api/projects", map[string]string{"orgId": orgID, "name": "Mine", "slug": "mine"}))
	owner.mustDo(http.StatusCreated, "POST", "/api/projects", map[string]string{"orgId": orgID, "name": "Other", "slug": "other"})
	run, err := d.InsertJobRun(context.Background(), mine.ID, "validate", []byte("{}"))
	if err != nil {
		t.Fatal(err)
	}
	cancel := map[string]string{"action": "cancel"}
	owner.mustDo(http.StatusNotFound, "POST", "/api/projects/other/jobs/"+run.ID+"/control", cancel)
	owner.mustDo(http.StatusNotFound, "POST", "/api/projects/mine/jobs/not-a-run/control", cancel)
	// In its own project the run is found and the action itself is checked.
	owner.mustDo(http.StatusBadRequest, "POST", "/api/projects/mine/jobs/"+run.ID+"/control", map[string]string{"action": "nope"})
}

func TestConsoleLinksOnlyForThoseTheGatewayLetsIn(t *testing.T) {
	services := []health.ServiceHealth{
		{ID: "grafana", ConsoleURL: "/grafana/"}, {ID: "mlflow", ConsoleURL: "/mlflow/"},
		{ID: "jupyter", ConsoleURL: "/jupyter/lab"}, {ID: "redis"},
	}
	member := consolesFor(services, false)
	if member[0].ConsoleURL == "" || member[1].ConsoleURL != "" || member[2].ConsoleURL != "" {
		t.Fatalf("member sees %+v", member)
	}
	if services[1].ConsoleURL == "" {
		t.Fatal("the shared list was changed")
	}
	if admin := consolesFor(services, true); admin[1].ConsoleURL == "" || admin[2].ConsoleURL == "" {
		t.Fatalf("admin sees %+v", admin)
	}
}
