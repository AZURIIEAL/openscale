package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/AZURIIEAL/openscale/control-plane/internal/auth"
	"github.com/AZURIIEAL/openscale/control-plane/internal/db"
	"github.com/AZURIIEAL/openscale/control-plane/internal/suggestions"
)

// SuggestionsHandler serves /api/projects/{p}/suggestions: changes someone
// (usually an AI assistant acting as them) proposes, which a person with
// the right role applies or dismisses. Applying replays the change as an
// ordinary API request with the applier's credentials.
type SuggestionsHandler struct {
	db  *db.DB
	api func() http.Handler
}

func NewSuggestionsHandler(database *db.DB, api func() http.Handler) *SuggestionsHandler {
	return &SuggestionsHandler{db: database, api: api}
}

// List handles GET .../suggestions?status=pending|applied|dismissed.
func (h *SuggestionsHandler) List(w http.ResponseWriter, r *http.Request) {
	status := r.URL.Query().Get("status")
	switch status {
	case "", suggestions.StatusPending, suggestions.StatusApplied, suggestions.StatusDismissed:
	default:
		http.Error(w, "status must be pending, applied or dismissed", http.StatusBadRequest)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()
	list, err := h.db.ListSuggestions(ctx, ProjectIDFromRequest(r), status)
	if err != nil {
		writeSuggestionErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

// Create handles POST .../suggestions: {kind, target, title, rationale?,
// change}. Proposing changes nothing, so anyone who can read may.
func (h *SuggestionsHandler) Create(w http.ResponseWriter, r *http.Request) {
	var in suggestions.Input
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 256<<10)).Decode(&in); err != nil {
		http.Error(w, "body must be {kind, target, title, rationale, change}", http.StatusBadRequest)
		return
	}
	in, err := in.Normalize()
	if err != nil {
		writeSuggestionErr(w, err)
		return
	}
	id, _ := identityFrom(r.Context())
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()
	s, err := h.db.CreateSuggestion(ctx, ProjectIDFromRequest(r), id.User.ID, in)
	if err != nil {
		writeSuggestionErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, s)
}

// Apply handles POST .../suggestions/{id}/apply (write role): sends the
// change as the caller. If the project refuses it, the suggestion stays
// pending with the reason and the answer is 422.
func (h *SuggestionsHandler) Apply(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	defer cancel()
	project, _ := ProjectFromContext(r.Context())
	s, err := h.db.GetSuggestion(ctx, project.ID, chi.URLParam(r, "id"))
	if err != nil {
		writeSuggestionErr(w, err)
		return
	}
	if s.Status != suggestions.StatusPending {
		http.Error(w, "this suggestion was already "+s.Status, http.StatusConflict)
		return
	}

	req := suggestions.ApplyRequest(s)
	base := "/api/projects/" + project.ID
	creds := callerCreds(r)
	res := replay(ctx, h.api(), creds, req.Method, base+req.Path, req.Body)
	if res.Code == http.StatusNotFound && req.FallbackMethod != "" {
		res = replay(ctx, h.api(), creds, req.FallbackMethod, base+req.FallbackPath, req.FallbackBody)
	}
	if res.Code >= 300 {
		msg := strings.TrimSpace(res.Body.String())
		if res.Code == http.StatusNotFound {
			msg = "the " + strings.ReplaceAll(s.Kind, "_", " ") + " target " + s.Target + " was not found"
		}
		_ = h.db.NoteSuggestionError(ctx, project.ID, s.ID, msg)
		http.Error(w, msg, http.StatusUnprocessableEntity)
		return
	}

	id, _ := identityFrom(r.Context())
	decided, err := h.db.DecideSuggestion(ctx, project.ID, s.ID, suggestions.StatusApplied, id.User.ID)
	if err != nil {
		writeSuggestionErr(w, err)
		return
	}
	audit(ctx, h.db, r, project.OrgID, "suggestion.applied", project.Slug+"/"+s.Kind+"/"+s.Target,
		map[string]any{"title": s.Title, "proposedBy": s.ProposedBy.Email})
	writeJSON(w, http.StatusOK, decided)
}

// Dismiss handles POST .../suggestions/{id}/dismiss: editors and up, or the
// person who proposed it.
func (h *SuggestionsHandler) Dismiss(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()
	projectID := ProjectIDFromRequest(r)
	s, err := h.db.GetSuggestion(ctx, projectID, chi.URLParam(r, "id"))
	if err != nil {
		writeSuggestionErr(w, err)
		return
	}
	id, _ := identityFrom(r.Context())
	if !auth.Allowed(RoleFromContext(r.Context()), auth.ActWrite) && s.ProposedBy.ID != id.User.ID {
		http.Error(w, "only editors, or whoever proposed it, may dismiss a suggestion", http.StatusForbidden)
		return
	}
	decided, err := h.db.DecideSuggestion(ctx, projectID, s.ID, suggestions.StatusDismissed, id.User.ID)
	if err != nil {
		writeSuggestionErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, decided)
}

func writeSuggestionErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, suggestions.ErrInvalid):
		http.Error(w, err.Error(), http.StatusBadRequest)
	case errors.Is(err, db.ErrNotFound):
		http.Error(w, "suggestion not found", http.StatusNotFound)
	case errors.Is(err, db.ErrConflict):
		http.Error(w, "this suggestion was already decided", http.StatusConflict)
	case errors.Is(err, db.ErrTooMany):
		http.Error(w, "this project already has the most open suggestions it may hold; apply or dismiss some first", http.StatusTooManyRequests)
	default:
		http.Error(w, err.Error(), http.StatusInternalServerError)
	}
}
