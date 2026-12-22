package api

import (
	"context"
	"errors"
	"io"
	"net/http"
	"path"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/AZURIIEAL/openscale/control-plane/internal/datasets"
	"github.com/AZURIIEAL/openscale/control-plane/internal/db"
	"github.com/AZURIIEAL/openscale/control-plane/internal/lake"
)

// lakeFiles is what reading a dataset's files needs from the lake.
type lakeFiles interface {
	ListPrefix(ctx context.Context, prefix string) ([]lake.Object, error)
	GetObject(ctx context.Context, key string) (io.ReadCloser, int64, error)
}

// lakeStore is lakeFiles plus the writes uploads and deletes need.
type lakeStore interface {
	lakeFiles
	PutObject(ctx context.Context, key string, body io.Reader, size int64, contentType string) (int64, error)
	DeleteObject(ctx context.Context, key string) error
	DeletePrefix(ctx context.Context, prefix string) error
}

// DatasetFilesHandler hands a dataset's Parquet files to clients that read
// whole datasets (the notebook helper, openscale.dataset). They go through
// here, not to the lake, so project membership and roles apply.
type DatasetFilesHandler struct {
	db   *db.DB
	lake lakeFiles
}

func NewDatasetFilesHandler(database *db.DB, files lakeFiles) *DatasetFilesHandler {
	return &DatasetFilesHandler{db: database, lake: files}
}

// partName is a Parquet file directly under the dataset's data/ prefix.
var partName = regexp.MustCompile(`^[A-Za-z0-9._-]+\.parquet$`)

type datasetFile struct {
	Name      string `json:"name"`
	SizeBytes int64  `json:"sizeBytes"`
}

// List handles GET /api/projects/{p}/datasets/{name}/files.
func (h *DatasetFilesHandler) List(w http.ResponseWriter, r *http.Request) {
	ds, ok := h.ready(w, r)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	prefix := datasets.DataPrefix(ds.ProjectID, ds.ID)
	objects, err := h.lake.ListPrefix(ctx, prefix)
	if err != nil {
		http.Error(w, "the lake isn't reachable right now", http.StatusBadGateway)
		return
	}
	files := []datasetFile{}
	for _, o := range objects {
		name := strings.TrimPrefix(o.Key, prefix)
		if partName.MatchString(name) {
			files = append(files, datasetFile{Name: name, SizeBytes: o.SizeBytes})
		}
	}
	sort.Slice(files, func(i, j int) bool { return files[i].Name < files[j].Name })
	writeJSON(w, http.StatusOK, files)
}

// Get handles GET /api/projects/{p}/datasets/{name}/files/{part}: one
// Parquet file, streamed.
func (h *DatasetFilesHandler) Get(w http.ResponseWriter, r *http.Request) {
	part := chi.URLParam(r, "part")
	if !partName.MatchString(part) || path.Base(part) != part {
		http.Error(w, "not a Parquet file of this dataset", http.StatusBadRequest)
		return
	}
	ds, ok := h.ready(w, r)
	if !ok {
		return
	}
	body, size, err := h.lake.GetObject(r.Context(), datasets.DataPrefix(ds.ProjectID, ds.ID)+part)
	if errors.Is(err, lake.ErrNotFound) {
		http.Error(w, "no such file in this dataset", http.StatusNotFound)
		return
	}
	if err != nil {
		http.Error(w, "the lake isn't reachable right now", http.StatusBadGateway)
		return
	}
	defer body.Close()
	w.Header().Set("Content-Type", "application/vnd.apache.parquet")
	w.Header().Set("Content-Length", strconv.FormatInt(size, 10))
	_, _ = io.Copy(w, body)
}

// ready loads the route's dataset; one that isn't ready has nothing to read.
func (h *DatasetFilesHandler) ready(w http.ResponseWriter, r *http.Request) (datasets.Dataset, bool) {
	if h.lake == nil {
		http.Error(w, "the lake isn't configured", http.StatusServiceUnavailable)
		return datasets.Dataset{}, false
	}
	project, _ := ProjectFromContext(r.Context())
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()
	ds, err := h.db.GetDataset(ctx, project.ID, chi.URLParam(r, "name"))
	if err != nil {
		writeDatasetErr(w, err)
		return datasets.Dataset{}, false
	}
	if ds.Status != datasets.StatusReady {
		http.Error(w, "dataset "+ds.Name+" is "+string(ds.Status)+", not ready", http.StatusConflict)
		return datasets.Dataset{}, false
	}
	return ds, true
}
