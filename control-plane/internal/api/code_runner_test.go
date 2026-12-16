package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/rs/zerolog"
	"nhooyr.io/websocket"

	"github.com/AZURIIEAL/openscale/control-plane/internal/db"
	"github.com/AZURIIEAL/openscale/control-plane/internal/db/dbtest"
	"github.com/AZURIIEAL/openscale/control-plane/internal/metrics"
)

// fakeJupyter is just enough of Jupyter Server for code steps: kernels,
// their channels WebSocket, and one project's notebooks.
type fakeJupyter struct {
	mu          sync.Mutex
	codes       []string // every execute_request's code, in order
	deleted     int
	interrupted int
	notebooks   map[string]string
}

func (f *fakeJupyter) handler(t *testing.T) http.Handler {
	mux := http.NewServeMux()
	auth := func(h http.HandlerFunc) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			if r.Header.Get("Authorization") != "token jupyter-secret" {
				http.Error(w, "forbidden", http.StatusForbidden)
				return
			}
			h(w, r)
		}
	}
	mux.HandleFunc("POST /jupyter/api/kernels", auth(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusCreated)
		_, _ = w.Write([]byte(`{"id":"k1","name":"python3"}`))
	}))
	mux.HandleFunc("DELETE /jupyter/api/kernels/k1", auth(func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		f.deleted++
		f.mu.Unlock()
		w.WriteHeader(http.StatusNoContent)
	}))
	mux.HandleFunc("POST /jupyter/api/kernels/k1/interrupt", auth(func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		f.interrupted++
		f.mu.Unlock()
		w.WriteHeader(http.StatusNoContent)
	}))
	mux.HandleFunc("GET /jupyter/api/contents/{path...}", auth(func(w http.ResponseWriter, r *http.Request) {
		nb, ok := f.notebooks[r.PathValue("path")]
		if !ok {
			http.NotFound(w, r)
			return
		}
		_, _ = w.Write([]byte(`{"type":"notebook","content":` + nb + `}`))
	}))
	mux.HandleFunc("GET /jupyter/api/kernels/k1/channels", auth(func(w http.ResponseWriter, r *http.Request) {
		conn, err := websocket.Accept(w, r, nil)
		if err != nil {
			return
		}
		defer conn.CloseNow()
		ctx := r.Context()
		for {
			_, data, err := conn.Read(ctx)
			if err != nil {
				return
			}
			var req struct {
				Header struct {
					MsgID string `json:"msg_id"`
				} `json:"header"`
				Content struct{ Code string } `json:"content"`
			}
			_ = json.Unmarshal(data, &req)
			f.mu.Lock()
			f.codes = append(f.codes, req.Content.Code)
			f.mu.Unlock()
			send := func(channel, msgType string, content map[string]any) {
				b, _ := json.Marshal(map[string]any{"channel": channel, "header": map[string]any{"msg_type": msgType},
					"parent_header": map[string]any{"msg_id": req.Header.MsgID}, "content": content})
				_ = conn.Write(ctx, websocket.MessageText, b)
			}
			code := req.Content.Code
			switch {
			case strings.Contains(code, "sleep"):
				continue // never answers: only a cancel ends it
			case strings.Contains(code, "raise"):
				send("iopub", "error", map[string]any{"ename": "ValueError", "evalue": "bad", "traceback": []string{"\x1b[31mValueError\x1b[0m: bad"}})
				send("shell", "execute_reply", map[string]any{"status": "error"})
			default:
				first := strings.SplitN(code, "\n", 2)[0]
				send("iopub", "stream", map[string]any{"name": "stdout", "text": "ran: " + first + "\n"})
				send("shell", "execute_reply", map[string]any{"status": "ok"})
			}
			send("iopub", "status", map[string]any{"execution_state": "idle"})
		}
	}))
	return mux
}

func codeServer(t *testing.T) (*httptest.Server, *db.DB, *pgxpool.Pool, *Orchestrator, *CodeRunner, *fakeJupyter) {
	t.Helper()
	d, pool := dbtest.NewWithPool(t)
	fake := &fakeJupyter{notebooks: map[string]string{
		"projects/etl/clean.ipynb": `{"cells":[{"cell_type":"code","source":"print('one')"},{"cell_type":"markdown","source":"x"},{"cell_type":"code","source":"raise ValueError('bad')"}]}`,
	}}
	jup := httptest.NewServer(fake.handler(t))
	t.Cleanup(jup.Close)
	code := NewCodeRunner(d, nil, jup.URL+"/jupyter", "jupyter-secret", zerolog.Nop())
	code.pollEvery = 20 * time.Millisecond
	orch := NewOrchestrator(d, NewDispatcher(d, nil).WithCode(code), zerolog.Nop())
	srv := httptest.NewServer(NewRouter(Deps{
		DB: d, Metrics: metrics.New(d), FrontendOrigin: "http://localhost:5173",
		Orchestrator: orch, Code: code, Auth: AuthConfig{SessionTTL: time.Hour},
	}))
	t.Cleanup(srv.Close)
	return srv, d, pool, orch, code, fake
}

type codeRun struct {
	Status    string  `json:"status"`
	Error     *string `json:"error"`
	LogOutput *string `json:"logOutput"`
}

func TestPythonStepRunsOnTheNotebookServer(t *testing.T) {
	srv, d, _, orch, code, fake := codeServer(t)
	owner, orgID := setupOwner(t, srv)
	owner.mustDo(http.StatusCreated, "POST", "/api/projects", map[string]string{"orgId": orgID, "name": "Etl"})

	// The catalog offers the code steps, as pipeline-only.
	catalog := decode[[]struct {
		Type         string `json:"type"`
		PipelineOnly bool   `json:"pipelineOnly"`
	}](t, owner.mustDo(http.StatusOK, "GET", "/api/jobs/catalog", nil))
	if len(catalog) != 2 || catalog[0].Type != "python" || !catalog[0].PipelineOnly {
		t.Fatalf("catalog = %+v", catalog)
	}
	owner.mustDo(http.StatusBadRequest, "POST", "/api/projects/etl/jobs/python/run", map[string]any{"code": "print(1)"})

	steps := []map[string]any{{"id": "hello", "jobType": "python", "dependsOn": []string{},
		"params": map[string]any{"code": "print('hi {{params.who}}')"}}}
	owner.mustDo(http.StatusCreated, "POST", "/api/projects/etl/pipelines",
		map[string]any{"name": "py", "steps": steps, "parameters": []map[string]any{{"name": "who", "default": "you"}}})
	run := decode[runState](t, owner.mustDo(http.StatusAccepted, "POST", "/api/projects/etl/pipelines/py/run",
		map[string]any{"params": map[string]any{"who": "there"}}))

	orch.reconcile(context.Background())
	code.Wait()
	r := decode[runState](t, owner.mustDo(http.StatusOK, "GET", "/api/projects/etl/pipeline-runs/"+run.ID, nil))
	job, err := d.GetJobRun(context.Background(), r.Jobs[0].RunID)
	if err != nil {
		t.Fatal(err)
	}
	if job.Status != "succeeded" || job.LogOutput == nil || !strings.Contains(*job.LogOutput, "ran: print('hi there')") {
		t.Fatalf("job = %s %v %v", job.Status, deref(job.Error), deref(job.LogOutput))
	}
	if len(fake.codes) != 2 || !strings.Contains(fake.codes[0], `openscale.configure(project="etl", token="osk_`) ||
		!strings.Contains(fake.codes[0], `params = {"who": "there"}`) {
		t.Fatalf("kernel got %q", fake.codes)
	}
	if fake.deleted != 1 {
		t.Errorf("kernel shut down %d times", fake.deleted)
	}
	// The step's token is gone once it ends.
	tokens := decode[[]struct{ Name string }](t, owner.mustDo(http.StatusOK, "GET", "/api/auth/tokens", nil))
	for _, tok := range tokens {
		if tok.Name == codeStepTokenName {
			t.Errorf("the step's token outlived it: %+v", tokens)
		}
	}
	orch.reconcile(context.Background())
	if r := decode[runState](t, owner.mustDo(http.StatusOK, "GET", "/api/projects/etl/pipeline-runs/"+run.ID, nil)); r.Status != "succeeded" {
		t.Errorf("pipeline run = %+v", r)
	}
}

func TestNotebookStepStopsAtTheFailingCell(t *testing.T) {
	srv, d, _, orch, code, fake := codeServer(t)
	owner, orgID := setupOwner(t, srv)
	owner.mustDo(http.StatusCreated, "POST", "/api/projects", map[string]string{"orgId": orgID, "name": "Etl"})
	steps := []map[string]any{{"jobType": "notebook", "params": map[string]any{"notebook": "clean.ipynb"}}}
	owner.mustDo(http.StatusCreated, "POST", "/api/projects/etl/pipelines", map[string]any{"name": "nb", "steps": steps})
	run := decode[runState](t, owner.mustDo(http.StatusAccepted, "POST", "/api/projects/etl/pipelines/nb/run", nil))

	orch.reconcile(context.Background())
	code.Wait()
	r := decode[runState](t, owner.mustDo(http.StatusOK, "GET", "/api/projects/etl/pipeline-runs/"+run.ID, nil))
	job, _ := d.GetJobRun(context.Background(), r.Jobs[0].RunID)
	if job.Status != "failed" || deref(job.Error) != "cell 2: ValueError: bad" {
		t.Fatalf("job = %s %q", job.Status, deref(job.Error))
	}
	if !strings.Contains(deref(job.LogOutput), "ran: print('one')") || !strings.Contains(deref(job.LogOutput), "ValueError: bad") {
		t.Errorf("log = %q", deref(job.LogOutput))
	}
	if len(fake.codes) != 3 {
		t.Errorf("kernel ran %d chunks, want setup + 2 cells", len(fake.codes))
	}
}

func TestCodeStepCanBeCancelled(t *testing.T) {
	srv, d, pool, orch, code, fake := codeServer(t)
	owner, orgID := setupOwner(t, srv)
	owner.mustDo(http.StatusCreated, "POST", "/api/projects", map[string]string{"orgId": orgID, "name": "Etl"})
	steps := []map[string]any{{"jobType": "python", "params": map[string]any{"code": "import time; time.sleep(9999)"}}}
	owner.mustDo(http.StatusCreated, "POST", "/api/projects/etl/pipelines", map[string]any{"name": "slow", "steps": steps})
	run := decode[runState](t, owner.mustDo(http.StatusAccepted, "POST", "/api/projects/etl/pipelines/slow/run", nil))
	orch.reconcile(context.Background())

	// Wait until the code is on the kernel, then cancel as the API does.
	deadline := time.Now().Add(5 * time.Second)
	for {
		fake.mu.Lock()
		n := len(fake.codes)
		fake.mu.Unlock()
		if n == 2 || time.Now().After(deadline) {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	owner.mustDo(http.StatusOK, "POST", "/api/projects/etl/pipeline-runs/"+run.ID+"/cancel", nil)
	code.Wait()
	var status string
	if err := pool.QueryRow(context.Background(), `SELECT status FROM control_plane.job_runs WHERE pipeline_run_id = $1::uuid`, run.ID).Scan(&status); err != nil {
		t.Fatal(err)
	}
	if status != "cancelled" || fake.interrupted != 1 || fake.deleted != 1 {
		t.Fatalf("status %s, interrupted %d, deleted %d", status, fake.interrupted, fake.deleted)
	}
	_ = d
}

func TestOnlyInstanceAdminsAddCodeSteps(t *testing.T) {
	srv, _, _, _, _, _ := codeServer(t)
	owner, orgID := setupOwner(t, srv)
	owner.mustDo(http.StatusCreated, "POST", "/api/projects", map[string]string{"orgId": orgID, "name": "Etl"})
	admin := invite(t, srv, owner, orgID, "admin@example.com", "admin")
	py := []map[string]any{{"jobType": "python", "params": map[string]any{"code": "print(1)"}}}
	if code, body := admin.do("POST", "/api/projects/etl/pipelines", map[string]any{"name": "py", "steps": py}); code != http.StatusForbidden {
		t.Fatalf("org admin saved a code step: %d %s", code, body)
	}
}

func deref(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}
