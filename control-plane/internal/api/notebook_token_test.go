package api

import (
	"net/http"
	"testing"
	"time"
)

type notebookTokenJSON struct {
	Token     string    `json:"token"`
	ExpiresAt time.Time `json:"expiresAt"`
}

func TestNotebookTokenIsShortLivedAndReplaced(t *testing.T) {
	srv := testServer(t)
	owner, orgID := setupOwner(t, srv) // the first account: an instance admin
	owner.mustDo(http.StatusCreated, "POST", "/api/projects", map[string]string{"orgId": orgID, "name": "Sales", "slug": "sales"})

	first := decode[notebookTokenJSON](t, owner.mustDo(http.StatusCreated, "POST", "/api/auth/notebook-token", nil))
	if first.Token == "" || time.Until(first.ExpiresAt) > 12*time.Hour+time.Minute || time.Until(first.ExpiresAt) < 11*time.Hour {
		t.Fatalf("token = %+v", first)
	}
	kernel := &client{t: t, base: owner.base, http: &http.Client{}, bearer: first.Token}
	kernel.mustDo(http.StatusOK, "GET", "/api/projects/sales/datasets", nil)

	// A new notebook token replaces the last one.
	second := decode[notebookTokenJSON](t, owner.mustDo(http.StatusCreated, "POST", "/api/auth/notebook-token", nil))
	kernel.mustDo(http.StatusUnauthorized, "GET", "/api/projects/sales/datasets", nil)
	kernel.bearer = second.Token
	kernel.mustDo(http.StatusOK, "GET", "/api/projects/sales/datasets", nil)

	// They don't pile up in the account's token list.
	list := decode[[]struct {
		Name string `json:"name"`
	}](t, owner.mustDo(http.StatusOK, "GET", "/api/auth/tokens", nil))
	n := 0
	for _, tok := range list {
		if tok.Name == notebookTokenName {
			n++
		}
	}
	if n != 1 {
		t.Fatalf("%d notebook tokens listed, want 1", n)
	}

	// Notebooks are for instance admins only.
	member := invite(t, srv, owner, orgID, "eve@example.com", "admin")
	member.mustDo(http.StatusForbidden, "POST", "/api/auth/notebook-token", nil)
}
