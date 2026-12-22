package api

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/AZURIIEAL/openscale/control-plane/internal/datasets"
	"github.com/AZURIIEAL/openscale/control-plane/internal/db/dbtest"
	"github.com/AZURIIEAL/openscale/control-plane/internal/lake"
	"github.com/AZURIIEAL/openscale/control-plane/internal/metrics"
)

// fakeLake holds objects in memory.
type fakeLake map[string][]byte

func (f fakeLake) ListPrefix(_ context.Context, prefix string) ([]lake.Object, error) {
	var out []lake.Object
	for k, v := range f {
		if strings.HasPrefix(k, prefix) {
			out = append(out, lake.Object{Key: k, SizeBytes: int64(len(v))})
		}
	}
	return out, nil
}

func (f fakeLake) GetObject(_ context.Context, key string) (io.ReadCloser, int64, error) {
	v, ok := f[key]
	if !ok {
		return nil, 0, lake.ErrNotFound
	}
	return io.NopCloser(bytes.NewReader(v)), int64(len(v)), nil
}

func (f fakeLake) PutObject(_ context.Context, key string, body io.Reader, _ int64, _ string) (int64, error) {
	raw, err := io.ReadAll(body)
	if err != nil {
		return 0, err
	}
	f[key] = raw
	return int64(len(raw)), nil
}

func (f fakeLake) DeleteObject(_ context.Context, key string) error {
	delete(f, key)
	return nil
}

func (f fakeLake) DeletePrefix(_ context.Context, prefix string) error {
	for k := range f {
		if strings.HasPrefix(k, prefix) {
			delete(f, k)
		}
	}
	return nil
}

type fileJSON struct {
	Name      string `json:"name"`
	SizeBytes int64  `json:"sizeBytes"`
}

func TestDatasetFilesStreamOnlyTheDatasetsParquet(t *testing.T) {
	d, pool := dbtest.NewWithPool(t)
	files := fakeLake{}
	srv := httptest.NewServer(NewRouter(Deps{
		DB: d, Metrics: metrics.New(d), FrontendOrigin: "http://localhost:5173",
		Auth: AuthConfig{SessionTTL: time.Hour}, LakeFiles: files,
	}))
	t.Cleanup(srv.Close)
	owner, orgID := setupOwner(t, srv)
	p := decode[struct {
		ID string `json:"id"`
	}](t, owner.mustDo(http.StatusCreated, "POST", "/api/projects", map[string]string{"orgId": orgID, "name": "Sales", "slug": "sales"}))
	viewer := invite(t, srv, owner, orgID, "vic@example.com", "viewer")

	ctx := context.Background()
	ready, err := d.CreateDataset(ctx, p.ID, "orders", "bronze", datasets.Source{Kind: datasets.SourceUpload, Filename: "orders.csv"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `UPDATE control_plane.datasets SET status = 'ready' WHERE id = $1`, ready.ID); err != nil {
		t.Fatal(err)
	}
	pending, err := d.CreateDataset(ctx, p.ID, "later", "bronze", datasets.Source{Kind: datasets.SourceUpload, Filename: "later.csv"})
	if err != nil {
		t.Fatal(err)
	}
	prefix := datasets.DataPrefix(p.ID, ready.ID)
	files[prefix+"part-00000.parquet"] = []byte("PAR1-zero")
	files[prefix+"part-00001.parquet"] = []byte("PAR1-one!")
	files[prefix+"_SUCCESS"] = nil
	files[datasets.DataPrefix(p.ID, ready.ID)[:len(prefix)-len("data/")]+"raw/orders.csv"] = []byte("a,b")
	files[datasets.DataPrefix(p.ID, pending.ID)+"part-00000.parquet"] = []byte("PAR1")

	base := "/api/projects/sales/datasets/orders/files"
	list := decode[[]fileJSON](t, viewer.mustDo(http.StatusOK, "GET", base, nil))
	if len(list) != 2 || list[0].Name != "part-00000.parquet" || list[1].Name != "part-00001.parquet" || list[0].SizeBytes != 9 {
		t.Fatalf("files = %+v", list)
	}

	code, body := viewer.do("GET", base+"/part-00001.parquet", nil)
	if code != http.StatusOK || body != "PAR1-one!" {
		t.Fatalf("part: %d %q", code, body)
	}

	// Nothing outside the dataset's Parquet: no other names, no paths.
	viewer.mustDo(http.StatusNotFound, "GET", base+"/part-00009.parquet", nil)
	viewer.mustDo(http.StatusBadRequest, "GET", base+"/_SUCCESS", nil)
	viewer.mustDo(http.StatusBadRequest, "GET", base+"/..%2Fraw%2Forders.csv", nil)
	// A dataset that isn't ready has nothing to read yet.
	viewer.mustDo(http.StatusConflict, "GET", "/api/projects/sales/datasets/later/files", nil)
	viewer.mustDo(http.StatusNotFound, "GET", "/api/projects/sales/datasets/nope/files", nil)
}
