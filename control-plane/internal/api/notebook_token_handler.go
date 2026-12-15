package api

import (
	"net/http"
	"time"

	"github.com/AZURIIEAL/openscale/control-plane/internal/auth"
	"github.com/AZURIIEAL/openscale/control-plane/internal/db"
)

const (
	notebookTokenName = "Notebooks"
	notebookTokenTTL  = 12 * time.Hour
)

// NotebookToken handles POST /api/auth/notebook-token. The notebook editor
// gives its kernels this token so openscale.dataset() and openscale.sql()
// call the control-plane as the person using the notebook. It lasts 12
// hours and replaces the caller's previous one, so they don't pile up.
// Instance admins only: they're the only ones who reach Jupyter.
func (h *AuthHandler) NotebookToken(w http.ResponseWriter, r *http.Request) {
	id, _ := identityFrom(r.Context())
	ctx, cancel := timeout(r)
	defer cancel()

	existing, err := h.db.ListAPITokens(ctx, id.User.ID)
	if err != nil {
		writeAuthErr(w, err)
		return
	}
	for _, t := range existing {
		if t.Name == notebookTokenName {
			_ = h.db.RevokeAPIToken(ctx, id.User.ID, t.ID)
		}
	}
	plain, hash, err := auth.NewToken(auth.APITokenPrefix)
	if err != nil {
		writeAuthErr(w, err)
		return
	}
	expires := time.Now().Add(notebookTokenTTL)
	if _, err := h.db.CreateAPIToken(ctx, id.User.ID, notebookTokenName, hash, plain[:12], &expires); err != nil {
		writeAuthErr(w, err)
		return
	}
	_ = h.db.RecordAudit(ctx, db.AuditEntry{UserID: id.User.ID, Action: "token.notebook", Target: notebookTokenName, IP: clientIP(r)})
	writeJSON(w, http.StatusCreated, map[string]any{"token": plain, "expiresAt": expires})
}
