package api

import (
	"context"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/AZURIIEAL/openscale/control-plane/internal/db"
)

// providerSpec is a provider the assistant knows, set up or not.
type providerSpec struct {
	ID, Name string
	// Env is its configuration from the environment.
	Env   ProviderConfig
	build func(ProviderConfig) provider
	// check asks the provider for its model list, which costs nothing and
	// sends only the key.
	check func(ProviderConfig) (url string, header http.Header)
}

func providerSpecs(cfg AssistantConfig) []providerSpec {
	return []providerSpec{
		{ID: "claude", Name: "Claude", Env: cfg.Claude, build: newClaudeProvider, check: func(c ProviderConfig) (string, http.Header) {
			base := c.BaseURL
			if base == "" {
				base = "https://api.anthropic.com"
			}
			return strings.TrimRight(base, "/") + "/v1/models", http.Header{"X-Api-Key": {c.APIKey}, "Anthropic-Version": {"2023-06-01"}}
		}},
		{ID: "groq", Name: "Groq", Env: cfg.Groq, build: newGroqProvider, check: func(c ProviderConfig) (string, http.Header) {
			base := c.BaseURL
			if base == "" {
				base = groqBaseURL
			}
			return strings.TrimRight(base, "/") + "/models", http.Header{"Authorization": {"Bearer " + c.APIKey}}
		}},
	}
}

// config is the spec with the key in force: the saved one, else the
// environment's.
func (s providerSpec) config(saved db.AssistantSettings) ProviderConfig {
	cfg := s.Env
	if key := saved.Keys[s.ID]; key != "" {
		cfg.APIKey = key
	}
	return cfg
}

// available are the providers with a key, the default first.
func (h *AssistantHandler) available(ctx context.Context) ([]provider, error) {
	saved, err := h.db.GetAssistantSettings(ctx)
	if err != nil {
		return nil, err
	}
	out := []provider{}
	for _, s := range h.specs {
		cfg := s.config(saved)
		if cfg.APIKey == "" {
			continue
		}
		if p := s.build(cfg); s.ID == saved.Provider {
			out = slices.Insert(out, 0, p)
		} else {
			out = append(out, p)
		}
	}
	return out, nil
}

func (h *AssistantHandler) spec(id string) (providerSpec, bool) {
	i := slices.IndexFunc(h.specs, func(s providerSpec) bool { return s.ID == id })
	if i < 0 {
		return providerSpec{}, false
	}
	return h.specs[i], true
}

type providerSetting struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Model string `json:"model"`
	// Key is where its key comes from: "saved" here, the "server"'s
	// environment, or "" for none.
	Key string `json:"key"`
	// Ending is the end of a saved key, to tell keys apart.
	Ending string `json:"ending,omitempty"`
}

// Settings handles GET /api/assistant/settings. It never carries a key.
func (h *AssistantHandler) Settings(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := timeout(r)
	defer cancel()
	saved, err := h.db.GetAssistantSettings(ctx)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	list := []providerSetting{}
	current := ""
	for _, s := range h.specs {
		cfg := s.config(saved)
		p := providerSetting{ID: s.ID, Name: s.Name, Model: s.build(cfg).Model}
		switch key := saved.Keys[s.ID]; {
		case key != "":
			p.Key = "saved"
			if len(key) >= 12 {
				p.Ending = key[len(key)-4:]
			}
		case cfg.APIKey != "":
			p.Key = "server"
		}
		if p.Key != "" && (current == "" || s.ID == saved.Provider) {
			current = s.ID
		}
		list = append(list, p)
	}
	writeJSON(w, http.StatusOK, map[string]any{"provider": current, "providers": list})
}

// SaveSettings handles PUT /api/assistant/settings {provider, apiKey?}: the
// provider becomes the default; without a new key it must already have one.
func (h *AssistantHandler) SaveSettings(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Provider string `json:"provider"`
		APIKey   string `json:"apiKey"`
	}
	if !decodeBody(w, r, &in) {
		return
	}
	s, ok := h.spec(in.Provider)
	if !ok {
		http.Error(w, "choose claude or groq", http.StatusBadRequest)
		return
	}
	key := strings.TrimSpace(in.APIKey)
	if len(key) > 500 || strings.ContainsFunc(key, func(c rune) bool { return c <= ' ' || c > '~' }) {
		http.Error(w, "that doesn't look like an API key: it has spaces or characters keys don't use", http.StatusBadRequest)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	if key == "" {
		saved, err := h.db.GetAssistantSettings(ctx)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		if s.config(saved).APIKey == "" {
			http.Error(w, "enter an API key for "+s.Name, http.StatusBadRequest)
			return
		}
	} else if err := checkKey(ctx, s, key); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	id, _ := identityFrom(r.Context())
	if err := h.db.SetAssistantProvider(ctx, s.ID, key, id.User.ID); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	audit(ctx, h.db, r, "", "assistant.settings", s.ID, map[string]any{"newKey": key != ""})
	h.Settings(w, r)
}

// checkKey refuses a key the provider refuses. A provider that can't be
// reached proves nothing about the key, so then it is accepted.
func checkKey(ctx context.Context, s providerSpec, key string) error {
	cfg := s.Env
	cfg.APIKey = key
	url, header := s.check(cfg)
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil
	}
	req.Header = header
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		return fmt.Errorf("%s didn't accept this key", s.Name)
	}
	return nil
}

// RevealKey handles GET /api/assistant/keys/{provider}: a saved key, for the
// admin who asks to see it. The environment's keys belong to whoever runs
// the server and are never shown.
func (h *AssistantHandler) RevealKey(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := timeout(r)
	defer cancel()
	saved, err := h.db.GetAssistantSettings(ctx)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	provider := chi.URLParam(r, "provider")
	key := saved.Keys[provider]
	if key == "" {
		http.Error(w, "no key is saved for this provider", http.StatusNotFound)
		return
	}
	audit(ctx, h.db, r, "", "assistant.key.view", provider, nil)
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]string{"apiKey": key})
}

// DeleteKey handles DELETE /api/assistant/keys/{provider}.
func (h *AssistantHandler) DeleteKey(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := timeout(r)
	defer cancel()
	provider := chi.URLParam(r, "provider")
	if err := h.db.DeleteAssistantKey(ctx, provider); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	audit(ctx, h.db, r, "", "assistant.key.delete", provider, nil)
	h.Settings(w, r)
}
