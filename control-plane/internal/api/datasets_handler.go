package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/AZURIIEAL/openscale/control-plane/internal/datasets"
	"github.com/AZURIIEAL/openscale/control-plane/internal/db"
	"github.com/AZURIIEAL/openscale/control-plane/internal/lake"
	"github.com/AZURIIEAL/openscale/control-plane/internal/queryengine"
)

// DatasetsHandler serves a project's datasets: list/get, create from an
// uploaded file or a URL, add a file, delete, and the preview/profile
// endpoints that go through the query engine.
type DatasetsHandler struct {
	db             *db.DB
	lake           lakeStore
	engine         *queryengine.Client
	dispatcher     *Dispatcher
	maxUploadBytes int64
}

func NewDatasetsHandler(database *db.DB, lakeClient lakeStore, engine *queryengine.Client, dispatcher *Dispatcher, maxUploadBytes int64) *DatasetsHandler {
	return &DatasetsHandler{db: database, lake: lakeClient, engine: engine, dispatcher: dispatcher, maxUploadBytes: maxUploadBytes}
}

// Job types the worker registers for datasets. "dataset_" prefixed so they
// sit together in the catalog.
const (
	jobDatasetFetch  = "dataset_fetch"
	jobDatasetIngest = "dataset_ingest"
)

// List handles GET /api/projects/{p}/datasets.
func (h *DatasetsHandler) List(w http.ResponseWriter, r *http.Request) {
	project, _ := ProjectFromContext(r.Context())
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	list, err := h.db.ListDatasets(ctx, project.ID)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

// Get handles GET /api/projects/{p}/datasets/{name}.
func (h *DatasetsHandler) Get(w http.ResponseWriter, r *http.Request) {
	ds, ok := h.load(w, r)
	if !ok {
		return
	}
	writeJSON(w, http.StatusOK, ds)
}

// Create handles POST /api/projects/{p}/datasets. Two bodies are accepted:
//
//   - multipart/form-data with fields `name` (optional), `layer` (optional)
//     and `file`: the file streams straight to the lake, then an ingest
//     job is queued.
//   - application/json {"name", "layer", "url"}: the row is created and a
//     fetch job (download + ingest) is queued.
func (h *DatasetsHandler) Create(w http.ResponseWriter, r *http.Request) {
	project, _ := ProjectFromContext(r.Context())
	mediaType, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))

	switch mediaType {
	case "multipart/form-data":
		h.createFromUpload(w, r, project.ID, "")
	case "application/json", "":
		h.createFromURL(w, r, project.ID)
	default:
		http.Error(w, "expected multipart/form-data (upload) or application/json (url)", http.StatusUnsupportedMediaType)
	}
}

// AddFile handles POST /api/projects/{p}/datasets/{name}/files: another raw
// file for an existing dataset (next month's export, say). The dataset is
// re-ingested so data/ and the stored schema cover every file. With a
// `replace=true` field before the file, the new file replaces the old ones
// (openscale.save() in a notebook or Python step).
func (h *DatasetsHandler) AddFile(w http.ResponseWriter, r *http.Request) {
	ds, ok := h.load(w, r)
	if !ok {
		return
	}
	if ds.Source.Kind == datasets.SourceDerived {
		http.Error(w, "this dataset is written by the "+ds.Source.Job+" job; re-run that job instead of adding files", http.StatusConflict)
		return
	}
	mediaType, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if mediaType != "multipart/form-data" {
		http.Error(w, "expected multipart/form-data", http.StatusUnsupportedMediaType)
		return
	}
	h.createFromUpload(w, r, ds.ProjectID, ds.Name)
}

func (h *DatasetsHandler) createFromURL(w http.ResponseWriter, r *http.Request, projectID string) {
	var in datasets.CreateInput
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		http.Error(w, "invalid request body", http.StatusBadRequest)
		return
	}
	in.Name = strings.TrimSpace(in.Name)
	in.URL = strings.TrimSpace(in.URL)
	if err := datasets.ValidateSourceURL(in.URL); err != nil {
		writeDatasetErr(w, err)
		return
	}
	if in.Name == "" {
		in.Name = datasets.NameFromFilename(datasets.FilenameFromURL(in.URL))
	}
	if err := datasets.ValidateName(in.Name); err != nil {
		writeDatasetErr(w, err)
		return
	}
	layer, err := datasets.NormalizeLayer(in.Layer)
	if err != nil {
		writeDatasetErr(w, err)
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	ds, err := h.db.CreateDataset(ctx, projectID, in.Name, layer, datasets.Source{Kind: datasets.SourceURL, URL: in.URL})
	if err != nil {
		writeDatasetErr(w, err)
		return
	}
	after, cancelAfter := afterRequest(r.Context())
	defer cancelAfter()
	h.queueJob(after, w, ds, jobDatasetFetch, map[string]any{"dataset_id": ds.ID, "dataset_name": ds.Name, "url": in.URL})
}

// createFromUpload streams the multipart `file` part to the lake. It reads
// the request with MultipartReader (not ParseMultipartForm, which buffers
// the file to memory/disk first), capped by MaxBytesReader. Text fields
// must precede the file part, which every browser FormData does.
//
// existingName is "" for a new dataset, or the dataset to add a file to.
func (h *DatasetsHandler) createFromUpload(w http.ResponseWriter, r *http.Request, projectID, existingName string) {
	r.Body = http.MaxBytesReader(w, r.Body, h.maxUploadBytes+1<<20) // + 1 MiB for the multipart framing
	mr, err := r.MultipartReader()
	if err != nil {
		http.Error(w, "invalid multipart body: "+err.Error(), http.StatusBadRequest)
		return
	}

	fields := map[string]string{}
	var ds datasets.Dataset
	var landed bool

	for {
		part, err := mr.NextPart()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			http.Error(w, "invalid multipart body: "+err.Error(), http.StatusBadRequest)
			return
		}

		if part.FormName() != "file" {
			val, _ := io.ReadAll(io.LimitReader(part, 4096))
			fields[part.FormName()] = strings.TrimSpace(string(val))
			continue
		}

		if landed {
			http.Error(w, "only one file per request", http.StatusBadRequest)
			return
		}
		filename := part.FileName()
		if !datasets.IsSupportedFilename(filename) {
			http.Error(w, "unsupported file type; use CSV, TSV, Parquet or JSON (optionally gzipped)", http.StatusBadRequest)
			return
		}

		ctx, cancel := context.WithTimeout(r.Context(), 30*time.Minute)
		defer cancel()

		if existingName != "" {
			ds, err = h.db.GetDataset(ctx, projectID, existingName)
		} else {
			name := fields["name"]
			if name == "" {
				name = datasets.NameFromFilename(filename)
			}
			if err = datasets.ValidateName(name); err != nil {
				writeDatasetErr(w, err)
				return
			}
			var layer string
			if layer, err = datasets.NormalizeLayer(fields["layer"]); err != nil {
				writeDatasetErr(w, err)
				return
			}
			ds, err = h.db.CreateDataset(ctx, projectID, name, layer, datasets.Source{Kind: datasets.SourceUpload, Filename: filename})
		}
		if err != nil {
			writeDatasetErr(w, err)
			return
		}

		if existingName != "" && fields["replace"] == "true" {
			if ds.Source.Kind != datasets.SourceUpload {
				http.Error(w, "only an uploaded dataset can be replaced; this one is "+ds.Source.Kind, http.StatusConflict)
				return
			}
		}
		key := datasets.RawObjectKey(projectID, ds.ID, filename)
		if _, err := h.lake.PutObject(ctx, key, part, -1, part.Header.Get("Content-Type")); err != nil {
			// The object store only shows an object once it is whole, so a
			// failed upload changed nothing: an existing dataset is still
			// what it was, and a new one goes, freeing its name for a retry.
			reason := "upload to lake failed: " + err.Error()
			if existingName == "" {
				after, cancel := afterRequest(r.Context())
				defer cancel()
				if derr := h.db.DeleteDataset(after, ds.ID); derr != nil {
					_ = h.db.MarkDatasetFailed(after, ds.ID, reason)
				}
			}
			status := http.StatusBadGateway
			var maxErr *http.MaxBytesError
			if errors.As(err, &maxErr) {
				status = http.StatusRequestEntityTooLarge
				reason = fmt.Sprintf("file exceeds the %d byte upload limit", h.maxUploadBytes)
			}
			http.Error(w, reason, status)
			return
		}
		landed = true

		// The file is in; finish the job even if the client has gone.
		after, cancelAfter := afterRequest(r.Context())
		defer cancelAfter()
		if existingName != "" {
			if fields["replace"] == "true" {
				// Only now: until the new file landed the old ones were the
				// only copy.
				if err := h.deleteOtherRawFiles(after, ds, key); err != nil {
					http.Error(w, "the new file is in, but the old ones couldn't be removed: "+err.Error(), http.StatusBadGateway)
					return
				}
			}
			if err := h.db.MarkDatasetPending(after, ds.ID); err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
		}
		h.queueJob(after, w, ds, jobDatasetIngest, map[string]any{"dataset_id": ds.ID, "dataset_name": ds.Name})
		return
	}

	http.Error(w, "multipart body has no `file` part", http.StatusBadRequest)
}

// afterRequest is a context for the bookkeeping that must happen even when
// the client hung up: with the request's own context every write would fail
// too, and the dataset would sit at pending forever.
func afterRequest(ctx context.Context) (context.Context, context.CancelFunc) {
	return context.WithTimeout(context.WithoutCancel(ctx), 30*time.Second)
}

func (h *DatasetsHandler) deleteOtherRawFiles(ctx context.Context, ds datasets.Dataset, keep string) error {
	files, err := h.lake.ListPrefix(ctx, datasets.RawPrefix(ds.ProjectID, ds.ID))
	if err != nil {
		return err
	}
	for _, f := range files {
		if f.Key == keep {
			continue
		}
		if err := h.lake.DeleteObject(ctx, f.Key); err != nil {
			return err
		}
	}
	return nil
}

// queueJob dispatches the worker job that completes the dataset and
// answers 202 with the dataset and the run. A dispatch failure marks the
// dataset failed so it never sits at pending forever.
func (h *DatasetsHandler) queueJob(ctx context.Context, w http.ResponseWriter, ds datasets.Dataset, jobType string, params map[string]any) {
	payload, _ := json.Marshal(params)
	run, err := h.dispatcher.Dispatch(ctx, ds.ProjectID, jobType, payload)
	if err != nil {
		_ = h.db.MarkDatasetFailed(ctx, ds.ID, "could not queue "+jobType+": "+err.Error())
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	if run.Error != nil {
		_ = h.db.MarkDatasetFailed(ctx, ds.ID, *run.Error)
		ds.Status = datasets.StatusFailed
		ds.Error = run.Error
	}
	writeJSON(w, http.StatusAccepted, map[string]any{"dataset": ds, "run": run})
}

// Delete handles DELETE /api/projects/{p}/datasets/{name}: the row and
// every lake object under the dataset's prefix.
func (h *DatasetsHandler) Delete(w http.ResponseWriter, r *http.Request) {
	ds, ok := h.load(w, r)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Minute)
	defer cancel()

	if err := h.lake.DeletePrefix(ctx, datasets.Prefix(ds.ProjectID, ds.ID)); err != nil {
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	if err := h.db.DeleteDataset(ctx, ds.ID); err != nil {
		writeDatasetErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// Preview handles GET /api/projects/{p}/datasets/{name}/preview?limit=20.
func (h *DatasetsHandler) Preview(w http.ResponseWriter, r *http.Request) {
	ds, ok := h.load(w, r)
	if !ok {
		return
	}
	if ds.Status != datasets.StatusReady {
		writeJSON(w, http.StatusOK, queryengine.Result{Error: "dataset is not ready yet"})
		return
	}
	limit := 20
	if v := r.URL.Query().Get("limit"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 && n <= 500 {
			limit = n
		}
	}
	ctx, cancel := context.WithTimeout(r.Context(), 60*time.Second)
	defer cancel()

	res, err := h.engine.Preview(ctx, ds.ProjectID, DatasetRef(ds), limit)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

// Profile handles GET /api/projects/{p}/datasets/{name}/profile. The
// stored profile (written by ingest) is served when present; otherwise it
// is computed live.
func (h *DatasetsHandler) Profile(w http.ResponseWriter, r *http.Request) {
	ds, ok := h.load(w, r)
	if !ok {
		return
	}
	if len(ds.Profile) > 0 && r.URL.Query().Get("refresh") == "" {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(ds.Profile)
		return
	}
	if ds.Status != datasets.StatusReady {
		writeJSON(w, http.StatusOK, queryengine.Profile{Error: "dataset is not ready yet"})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Minute)
	defer cancel()

	prof, err := h.engine.ProfileDataset(ctx, ds.ProjectID, DatasetRef(ds))
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	writeJSON(w, http.StatusOK, prof)
}

// maxRulesBody bounds a rules request: MaxRules rules of MaxRuleWhen
// characters, with room for notes and JSON framing.
const maxRulesBody = 2 << 20

type rulesBody struct {
	Rules json.RawMessage `json:"rules"`
}

// readRules decodes {"rules": [...]} and validates it against the dataset.
func readRules(w http.ResponseWriter, r *http.Request, ds datasets.Dataset) ([]datasets.Rule, error) {
	var body rulesBody
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxRulesBody)).Decode(&body); err != nil {
		return nil, fmt.Errorf("%w: expected {\"rules\": [...]}", datasets.ErrInvalidRules)
	}
	if len(body.Rules) == 0 {
		return nil, fmt.Errorf("%w: expected {\"rules\": [...]}", datasets.ErrInvalidRules)
	}
	return datasets.ParseRules(body.Rules, ds.Columns)
}

// UpdateRules handles PUT /api/projects/{p}/datasets/{name}/rules with
// {"rules": [...]}. The shape is checked here; for a ready dataset the
// query engine also checks that every condition is valid SQL over its
// columns, so a saved rule set always runs. 400 names the bad rule.
func (h *DatasetsHandler) UpdateRules(w http.ResponseWriter, r *http.Request) {
	ds, ok := h.load(w, r)
	if !ok {
		return
	}
	rules, err := readRules(w, r, ds)
	if err != nil {
		writeDatasetErr(w, err)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 60*time.Second)
	defer cancel()

	if ds.Status == datasets.StatusReady && len(rules) > 0 {
		res, err := h.engine.TestRules(ctx, ds.ProjectID, DatasetRef(ds), rules, true)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadGateway)
			return
		}
		if res.Error != "" {
			http.Error(w, res.Error, http.StatusBadRequest)
			return
		}
	}
	updated, err := h.db.UpdateDatasetRules(ctx, ds.ID, rules)
	if err != nil {
		writeDatasetErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, updated)
}

// UpdateColumnTypes handles PUT /api/projects/{p}/datasets/{name}/column-types
// with {"types": {"code": "VARCHAR"}}: the whole set, so a column left out
// goes back to its inferred type. The raw files are read again to apply it,
// so this answers 202 with the dataset (pending) and the ingest run.
func (h *DatasetsHandler) UpdateColumnTypes(w http.ResponseWriter, r *http.Request) {
	ds, ok := h.load(w, r)
	if !ok {
		return
	}
	if ds.Source.Kind == datasets.SourceDerived {
		http.Error(w, "this dataset is written by the "+ds.Source.Job+" job; change the types there, e.g. with CAST", http.StatusConflict)
		return
	}
	var body struct {
		Types map[string]string `json:"types"`
	}
	if !decodeBody(w, r, &body) {
		return
	}
	if body.Types == nil {
		http.Error(w, `expected {"types": {"column": "TYPE"}}`, http.StatusBadRequest)
		return
	}
	types, err := datasets.CheckColumnTypes(body.Types, ds.Columns)
	if err != nil {
		writeDatasetErr(w, err)
		return
	}
	ctx, cancel := afterRequest(r.Context())
	defer cancel()
	updated, err := h.db.SetColumnTypes(ctx, ds.ID, types)
	if errors.Is(err, db.ErrConflict) {
		http.Error(w, "the dataset is still loading; try again when it's done", http.StatusConflict)
		return
	}
	if err != nil {
		writeDatasetErr(w, err)
		return
	}
	h.queueJob(ctx, w, updated, jobDatasetIngest, map[string]any{"dataset_id": ds.ID, "dataset_name": ds.Name})
}

// TestRules handles POST /api/projects/{p}/datasets/{name}/rules/test with
// {"rules": [...]}, saved or not: what a validate run would keep, remove
// and flag, per rule, over the whole dataset. Like the SQL editor, a
// problem with the rules is a 200 {error}; nothing is written.
func (h *DatasetsHandler) TestRules(w http.ResponseWriter, r *http.Request) {
	ds, ok := h.load(w, r)
	if !ok {
		return
	}
	rules, err := readRules(w, r, ds)
	if err != nil {
		if errors.Is(err, datasets.ErrInvalidRules) {
			writeJSON(w, http.StatusOK, queryengine.RulesResult{Error: strings.TrimPrefix(err.Error(), datasets.ErrInvalidRules.Error()+": ")})
			return
		}
		writeDatasetErr(w, err)
		return
	}
	if ds.Status != datasets.StatusReady {
		writeJSON(w, http.StatusOK, queryengine.RulesResult{Error: "dataset is not ready yet"})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Minute)
	defer cancel()

	res, err := h.engine.TestRules(ctx, ds.ProjectID, DatasetRef(ds), rules, false)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

// DatasetRef builds the query engine's view of a dataset: its name and the
// Parquet glob under data/.
func DatasetRef(ds datasets.Dataset) queryengine.DatasetRef {
	return queryengine.DatasetRef{
		Name: ds.Name,
		Path: "s3://" + lake.Bucket + "/" + datasets.DataPrefix(ds.ProjectID, ds.ID) + "*.parquet",
	}
}

func (h *DatasetsHandler) load(w http.ResponseWriter, r *http.Request) (datasets.Dataset, bool) {
	project, _ := ProjectFromContext(r.Context())
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	ds, err := h.db.GetDataset(ctx, project.ID, chi.URLParam(r, "name"))
	if err != nil {
		writeDatasetErr(w, err)
		return datasets.Dataset{}, false
	}
	return ds, true
}

func writeDatasetErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, datasets.ErrInvalid), errors.Is(err, datasets.ErrInvalidRules):
		http.Error(w, err.Error(), http.StatusBadRequest)
	case errors.Is(err, db.ErrNotFound):
		http.Error(w, "dataset not found", http.StatusNotFound)
	case errors.Is(err, db.ErrConflict):
		http.Error(w, "a dataset with that name already exists in this project", http.StatusConflict)
	default:
		http.Error(w, err.Error(), http.StatusInternalServerError)
	}
}
