package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"time"

	"github.com/AZURIIEAL/openscale/control-plane/internal/db"
)

// AppearanceHandler serves each signed-in person's appearance settings
// (interface style, theme, accent color, shadow/font scale). Everyone,
// viewers included, chooses their own; nobody changes anyone else's.
type AppearanceHandler struct {
	db *db.DB
}

func NewAppearanceHandler(database *db.DB) *AppearanceHandler {
	return &AppearanceHandler{db: database}
}

// Get handles GET /api/appearance-settings.
func (h *AppearanceHandler) Get(w http.ResponseWriter, r *http.Request) {
	id, ok := identityFrom(r.Context())
	if !ok {
		http.Error(w, "sign in first", http.StatusUnauthorized)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	settings, err := h.db.GetAppearanceSettings(ctx, id.User.ID)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, settings)
}

// Update handles PUT /api/appearance-settings, replacing the caller's whole
// settings -- the frontend always sends its complete theme-store shape.
func (h *AppearanceHandler) Update(w http.ResponseWriter, r *http.Request) {
	id, ok := identityFrom(r.Context())
	if !ok {
		http.Error(w, "sign in first", http.StatusUnauthorized)
		return
	}
	var settings db.AppearanceSettings
	if err := json.NewDecoder(r.Body).Decode(&settings); err != nil {
		http.Error(w, "invalid request body", http.StatusBadRequest)
		return
	}
	if err := validAppearance(settings); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	saved, err := h.db.SetAppearanceSettings(ctx, id.User.ID, settings)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, saved)
}

// appearanceName is the shape of a visual mode, accent or chart style: the frontend
// owns the lists, the server only keeps junk out.
var appearanceName = regexp.MustCompile(`^[a-z][a-z0-9-]{0,31}$`)

func validAppearance(s db.AppearanceSettings) error {
	switch {
	case s.ThemeOverride != "light" && s.ThemeOverride != "dark":
		return errors.New("themeOverride must be light or dark")
	case !appearanceName.MatchString(s.VisualMode):
		return errors.New("visualMode must be a style name")
	case !appearanceName.MatchString(s.AccentID):
		return errors.New("accentId must be an accent name")
	case !appearanceName.MatchString(s.ChartStyle):
		return errors.New("chartStyle must be a chart style name")
	case s.ShadowScale < 0 || s.ShadowScale > 3:
		return errors.New("shadowScale must be between 0 and 3")
	case s.UIScale < 0.5 || s.UIScale > 2:
		return errors.New("uiScale must be between 0.5 and 2")
	}
	return nil
}
