package api

import (
	"bytes"
	"context"
	"errors"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/AZURIIEAL/openscale/control-plane/internal/datasets"
	"github.com/AZURIIEAL/openscale/control-plane/internal/db"
	"github.com/AZURIIEAL/openscale/control-plane/internal/db/dbtest"
	"github.com/AZURIIEAL/openscale/control-plane/internal/metrics"
)

// brokenLake refuses every write.
type brokenLake struct{ fakeLake }

func (brokenLake) PutObject(_ context.Context, _ string, body io.Reader, _ int64, _ string) (int64, error) {
	_, _ = io.Copy(io.Discard, body)
	return 0, errors.New("disk full")
}

func uploadServer(t *testing.T, files lakeStore) (*db.DB, *client, string) {
	t.Helper()
	d := dbtest.New(t)
	srv := httptest.NewServer(NewRouter(Deps{
		DB: d, Metrics: metrics.New(d), FrontendOrigin: "http://localhost:5173", MaxUploadBytes: 1 << 20,
		Auth: AuthConfig{SessionTTL: time.Hour}, LakeFiles: files,
	}))
	t.Cleanup(srv.Close)
	owner, orgID := setupOwner(t, srv)
	p := decode[struct {
		ID string `json:"id"`
	}](t, owner.mustDo(http.StatusCreated, "POST", "/api/projects", map[string]string{"orgId": orgID, "name": "Sales", "slug": "sales"}))
	return d, owner, p.ID
}

func (c *client) upload(path, filename, content string, fields map[string]string) (int, string) {
	c.t.Helper()
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	for k, v := range fields {
		_ = mw.WriteField(k, v)
	}
	fw, _ := mw.CreateFormFile("file", filename)
	_, _ = fw.Write([]byte(content))
	_ = mw.Close()
	req, _ := http.NewRequest("POST", c.base+path, &buf)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	res, err := c.http.Do(req)
	if err != nil {
		c.t.Fatal(err)
	}
	defer res.Body.Close()
	out, _ := io.ReadAll(res.Body)
	return res.StatusCode, string(out)
}

func readyUpload(t *testing.T, d *db.DB, projectID string) datasets.Dataset {
	t.Helper()
	ds, err := d.CreateDataset(context.Background(), projectID, "orders", "bronze", datasets.Source{Kind: datasets.SourceUpload, Filename: "old.csv"})
	if err != nil {
		t.Fatal(err)
	}
	return ds
}

func TestReplacingAFileKeepsTheOldOnesUntilTheNewOneLanded(t *testing.T) {
	broken := brokenLake{fakeLake{}}
	d, owner, projectID := uploadServer(t, broken)
	ds := readyUpload(t, d, projectID)
	old := datasets.RawPrefix(projectID, ds.ID) + "old.csv"
	broken.fakeLake[old] = []byte("a\n1\n")

	code, _ := owner.upload("/api/projects/sales/datasets/orders/files", "new.csv", "a\n2\n", map[string]string{"replace": "true"})
	if code != http.StatusBadGateway {
		t.Fatalf("status %d", code)
	}
	if _, ok := broken.fakeLake[old]; !ok {
		t.Fatal("a failed upload deleted the dataset's files")
	}
	// Nothing about the dataset changed, so it isn't failed either.
	if got, _ := d.GetDataset(context.Background(), projectID, "orders"); got.Status != ds.Status || got.Error != nil {
		t.Fatalf("dataset = %s %v", got.Status, got.Error)
	}
}

func TestReplacingAFileRemovesTheOldOnes(t *testing.T) {
	files := fakeLake{}
	d, owner, projectID := uploadServer(t, files)
	ds := readyUpload(t, d, projectID)
	raw := datasets.RawPrefix(projectID, ds.ID)
	files[raw+"old.csv"] = []byte("a\n1\n")
	files[raw+"new.csv"] = []byte("a\n0\n")
	keep := datasets.DataPrefix(projectID, ds.ID) + "part-00000.parquet"
	files[keep] = []byte("PAR1")

	code, out := owner.upload("/api/projects/sales/datasets/orders/files", "new.csv", "a\n2\n", map[string]string{"replace": "true"})
	if code != http.StatusAccepted {
		t.Fatalf("status %d: %s", code, out)
	}
	if len(files) != 2 || string(files[raw+"new.csv"]) != "a\n2\n" || files[keep] == nil {
		t.Fatalf("lake holds %v", files)
	}
}

func TestAFailedFirstUploadFreesTheName(t *testing.T) {
	d, owner, projectID := uploadServer(t, brokenLake{fakeLake{}})
	code, out := owner.upload("/api/projects/sales/datasets", "orders.csv", "a\n1\n", nil)
	if code != http.StatusBadGateway || !strings.Contains(out, "disk full") {
		t.Fatalf("%d %s", code, out)
	}
	if list, _ := d.ListDatasets(context.Background(), projectID); len(list) != 0 {
		t.Fatalf("left behind: %+v", list)
	}
}

func TestADroppedUploadLeavesNothingPending(t *testing.T) {
	d, owner, projectID := uploadServer(t, fakeLake{})
	pr, pw := io.Pipe()
	mw := multipart.NewWriter(pw)
	ctx, drop := context.WithCancel(context.Background())
	req, _ := http.NewRequestWithContext(ctx, "POST", owner.base+"/api/projects/sales/datasets", pr)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	done := make(chan struct{})
	go func() {
		defer close(done)
		if res, err := owner.http.Do(req); err == nil {
			res.Body.Close()
		}
	}()
	fw, _ := mw.CreateFormFile("file", "orders.csv")
	_, _ = fw.Write([]byte("a\n1\n"))
	count := func() int {
		list, err := d.ListDatasets(context.Background(), projectID)
		if err != nil {
			t.Fatal(err)
		}
		return len(list)
	}
	waitFor(t, "the upload to start", func() bool { return count() == 1 })
	drop()
	_ = pw.CloseWithError(errors.New("gone"))
	<-done
	waitFor(t, "the half-made dataset to go", func() bool { return count() == 0 })
}

func waitFor(t *testing.T, what string, ok func() bool) {
	t.Helper()
	for end := time.Now().Add(5 * time.Second); time.Now().Before(end); time.Sleep(20 * time.Millisecond) {
		if ok() {
			return
		}
	}
	t.Fatalf("timed out waiting for %s", what)
}
