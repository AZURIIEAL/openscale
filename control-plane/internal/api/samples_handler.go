package api

import (
	"errors"
	"net/http"
	"strings"

	"github.com/AZURIIEAL/openscale/control-plane/internal/samples"
)

// SamplesHandler offers the shipped sample projects (samples/) as starting
// points for new projects.
type SamplesHandler struct {
	list     []samples.Sample
	projects *ProjectsHandler
}

func NewSamplesHandler(list []samples.Sample, projectsHandler *ProjectsHandler) *SamplesHandler {
	return &SamplesHandler{list: list, projects: projectsHandler}
}

// List handles GET /api/samples.
func (h *SamplesHandler) List(w http.ResponseWriter, _ *http.Request) {
	list := h.list
	if list == nil {
		list = []samples.Sample{}
	}
	writeJSON(w, http.StatusOK, list)
}

// CreateProject handles POST /api/projects/from-sample: {"orgId",
// "sample", "name"?, "slug"?}. A name or slug given replaces the sample's,
// so one sample can start several projects.
func (h *SamplesHandler) CreateProject(w http.ResponseWriter, r *http.Request) {
	var in struct {
		OrgID  string `json:"orgId"`
		Sample string `json:"sample"`
		Name   string `json:"name"`
		Slug   string `json:"slug"`
	}
	if !decodeBody(w, r, &in) {
		return
	}
	s, err := samples.Find(h.list, in.Sample)
	if err != nil {
		if errors.Is(err, samples.ErrUnknown) {
			http.Error(w, err.Error(), http.StatusNotFound)
			return
		}
		writeProjectErr(w, err)
		return
	}
	b := s.Bundle
	if name := strings.TrimSpace(in.Name); name != "" {
		b.Project.Name = name
		b.Project.Slug = in.Slug
	} else if in.Slug != "" {
		b.Project.Slug = in.Slug
	}
	if b.Project, err = b.Project.Normalize(); err != nil {
		writeProjectErr(w, err)
		return
	}

	ctx, cancel := timeout(r)
	defer cancel()
	org, ok := h.projects.orgForCreate(ctx, w, r, in.OrgID)
	if !ok {
		return
	}
	p, err := importBundle(ctx, h.projects.db, h.projects.dispatcher, org.ID, b)
	if err != nil {
		writeProjectErr(w, err)
		return
	}
	audit(ctx, h.projects.db, r, org.ID, "project.from_sample", p.Slug, map[string]any{"sample": s.Key})
	writeJSON(w, http.StatusCreated, p)
}
