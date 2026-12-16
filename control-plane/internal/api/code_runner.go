package api

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/rs/zerolog"
	"nhooyr.io/websocket"

	"github.com/AZURIIEAL/openscale/control-plane/internal/auth"
	"github.com/AZURIIEAL/openscale/control-plane/internal/coderun"
	"github.com/AZURIIEAL/openscale/control-plane/internal/db"
	"github.com/AZURIIEAL/openscale/control-plane/internal/jobs"
	"github.com/AZURIIEAL/openscale/control-plane/internal/redis"
)

// codeStepTokenName names the short-lived token a code step's kernel gets.
const codeStepTokenName = "Pipeline step"

// maxCodeLogLines bounds what a code step keeps of its output.
const maxCodeLogLines = 5000

// errCodeCancelled is the cause when someone cancels a running code step.
var errCodeCancelled = errors.New("cancelled")

// CodeRunner runs Python and notebook steps on the notebook server's
// kernels (internal/coderun). Each step gets a fresh kernel, connected to
// its project as the user the pipeline run runs as through a token that
// lives only as long as the step; output streams to the run's live log.
//
// shortcut: a step runs in a goroutine of this process, so a restart fails
// it (FailOrphanedRuns at startup) instead of resuming it.
type CodeRunner struct {
	db     *db.DB
	redis  *redis.Client
	base   string // Jupyter's base URL, e.g. http://jupyter:8888/jupyter
	token  string
	client *http.Client
	log    zerolog.Logger
	// pollEvery is how often a running step checks for a cancel.
	pollEvery time.Duration
	wg        sync.WaitGroup
}

func NewCodeRunner(database *db.DB, redisClient *redis.Client, jupyterURL, jupyterToken string, logger zerolog.Logger) *CodeRunner {
	return &CodeRunner{
		db: database, redis: redisClient, base: strings.TrimRight(jupyterURL, "/"), token: jupyterToken,
		client: &http.Client{Timeout: 30 * time.Second}, log: logger, pollEvery: 2 * time.Second,
	}
}

// Wait blocks until every step started so far has finished (tests).
func (c *CodeRunner) Wait() { c.wg.Wait() }

// Start runs a pipeline step's code job in the background. The run row is
// already inserted (queued); it moves to running here and ends terminal.
func (c *CodeRunner) Start(run jobs.Run, pipelineRunID string, variables map[string]string) {
	c.wg.Add(1)
	go func() {
		defer c.wg.Done()
		c.run(run, pipelineRunID, variables)
	}()
}

// codeLog collects a step's output for the run row and the live log.
type codeLog struct {
	c     *CodeRunner
	runID string
	lines []string
}

func (l *codeLog) add(line string) {
	if len(l.lines) == maxCodeLogLines {
		l.lines = append(l.lines, "… output cut here; only the first lines are kept")
	}
	if len(l.lines) > maxCodeLogLines {
		return
	}
	l.lines = append(l.lines, line)
	l.c.publish(l.runID, redis.JobEvent{Type: "log", Line: line})
}

func (c *CodeRunner) publish(runID string, ev redis.JobEvent) {
	if c.redis == nil {
		return
	}
	ev.JobID, ev.At = runID, time.Now().UTC().Format(time.RFC3339)
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	_ = c.redis.PublishJobEvent(ctx, ev)
}

func (c *CodeRunner) run(run jobs.Run, pipelineRunID string, variables map[string]string) {
	bg := context.Background()
	started, err := c.db.MarkJobRunning(bg, run.ID)
	if err != nil || !started {
		return // cancelled before it started, or the row is gone
	}
	c.publish(run.ID, redis.JobEvent{Type: "status", Status: string(jobs.StatusRunning)})
	out := &codeLog{c: c, runID: run.ID}

	status, failure := jobs.StatusSucceeded, c.execute(run, pipelineRunID, variables, out)
	var msg *string
	switch {
	case errors.Is(failure, errCodeCancelled):
		status = jobs.StatusCancelled
	case failure != nil:
		status = jobs.StatusFailed
		m := failure.Error()
		msg = &m
		out.add("error: " + m)
	}
	ctx, cancel := context.WithTimeout(bg, 10*time.Second)
	defer cancel()
	stored, err := c.db.FinishJobRun(ctx, run.ID, status, msg, strings.Join(out.lines, "\n"))
	if err != nil {
		c.log.Error().Err(err).Str("run", run.ID).Msg("code step: record outcome")
		return
	}
	c.publish(run.ID, redis.JobEvent{Type: "status", Status: string(stored)})
}

// execute does the step's work and says why it didn't succeed (nil when
// it did; errCodeCancelled when someone cancelled it).
func (c *CodeRunner) execute(run jobs.Run, pipelineRunID string, variables map[string]string, out *codeLog) error {
	var params map[string]any
	_ = json.Unmarshal(run.Params, &params)
	limit := time.Duration(coderun.TimeoutMinutes(params)) * time.Minute

	ctx, cancel := context.WithCancelCause(context.Background())
	defer cancel(nil)
	ctx, stop := context.WithTimeoutCause(ctx, limit, fmt.Errorf("stopped after the %s time limit", limit))
	defer stop()
	go c.watchCancel(ctx, run.ID, cancel)

	project, err := c.db.GetProject(ctx, run.ProjectID)
	if err != nil {
		return fmt.Errorf("couldn't load the project: %w", err)
	}
	user, err := c.runAs(ctx, pipelineRunID)
	if err != nil {
		return err
	}
	out.add(fmt.Sprintf("running as %s on the notebook server", user.Email))

	// What to run: the step's code, or the notebook's code cells.
	var chunks []string
	switch run.JobType {
	case coderun.JobPython:
		code, _ := params["code"].(string)
		chunks = []string{code}
	case coderun.JobNotebook:
		rel, _ := params["notebook"].(string)
		path, err := coderun.NotebookPath(project.Slug, rel)
		if err != nil {
			return err
		}
		raw, err := c.notebook(ctx, path)
		if err != nil {
			return err
		}
		if chunks, err = coderun.CodeCells(raw); err != nil {
			return err
		}
		out.add(fmt.Sprintf("running %s: %d code cells", rel, len(chunks)))
	default:
		return fmt.Errorf("%s isn't a code step", run.JobType)
	}

	token, revoke, err := c.mintToken(ctx, user, limit)
	if err != nil {
		return err
	}
	defer revoke()

	kernelID, err := c.startKernel(ctx)
	if err != nil {
		return err
	}
	defer c.shutdownKernel(kernelID)

	conn, err := c.dial(ctx, kernelID)
	if err != nil {
		return err
	}
	defer conn.CloseNow()
	frames := make(chan []byte, 64)
	go func() {
		defer close(frames)
		for {
			_, data, err := conn.Read(ctx)
			if err != nil {
				return
			}
			select {
			case frames <- data:
			case <-ctx.Done():
				return
			}
		}
	}()

	session := newID()
	if err := c.runChunk(ctx, conn, frames, session, coderun.SetupCode(project.Slug, token, variables), out); err != nil {
		return c.why(ctx, kernelID, fmt.Errorf("setting up the kernel failed: %w", err))
	}
	for i, code := range chunks {
		if err := c.runChunk(ctx, conn, frames, session, code, out); err != nil {
			if run.JobType == coderun.JobNotebook {
				err = fmt.Errorf("cell %d: %w", i+1, err)
			}
			return c.why(ctx, kernelID, err)
		}
	}
	return nil
}

// why turns a failure into the reason recorded: a cancel or the time limit
// wins over whatever the interrupted code reported.
func (c *CodeRunner) why(ctx context.Context, kernelID string, err error) error {
	if ctx.Err() == nil {
		return err
	}
	c.interruptKernel(kernelID)
	return context.Cause(ctx)
}

// runChunk executes one piece of code and waits for it to finish.
func (c *CodeRunner) runChunk(ctx context.Context, conn *websocket.Conn, frames <-chan []byte, session, code string, out *codeLog) error {
	msgID := newID()
	if err := conn.Write(ctx, websocket.MessageText, coderun.ExecuteRequest(msgID, session, code)); err != nil {
		return fmt.Errorf("couldn't send code to the kernel: %w", err)
	}
	col := coderun.NewCollector(msgID)
	for {
		select {
		case <-ctx.Done():
			return context.Cause(ctx)
		case f, ok := <-frames:
			if !ok {
				if ctx.Err() != nil {
					return context.Cause(ctx)
				}
				return errors.New("the kernel stopped (it may have run out of memory)")
			}
			lines, done := col.Feed(f)
			for _, l := range lines {
				out.add(l)
			}
			if !done {
				continue
			}
			if err := col.Err(); err != nil {
				for _, l := range col.Traceback() {
					out.add(l)
				}
				return err
			}
			return nil
		}
	}
}

// runAs is the user a pipeline run's code steps run as: they must still be
// an instance admin, as they had to be to add the step.
func (c *CodeRunner) runAs(ctx context.Context, pipelineRunID string) (auth.User, error) {
	if pipelineRunID == "" {
		return auth.User{}, errors.New("code steps only run in pipelines")
	}
	id, err := c.db.PipelineRunAs(ctx, pipelineRunID)
	if err != nil {
		return auth.User{}, err
	}
	if id == "" {
		return auth.User{}, errors.New("no one to run this code as: an instance admin has to open the pipeline and save it first")
	}
	user, err := c.db.GetUser(ctx, id)
	if err != nil {
		return auth.User{}, fmt.Errorf("the user this pipeline runs as is gone: %w", err)
	}
	if !user.IsInstanceAdmin {
		return auth.User{}, fmt.Errorf("%s, who this pipeline runs as, is no longer an instance admin; an instance admin has to save the pipeline again", user.Email)
	}
	return user, nil
}

// mintToken gives the kernel a token of its own for the step's duration;
// revoke removes it once the step ends.
func (c *CodeRunner) mintToken(ctx context.Context, user auth.User, limit time.Duration) (string, func(), error) {
	plain, hash, err := auth.NewToken(auth.APITokenPrefix)
	if err != nil {
		return "", nil, err
	}
	expires := time.Now().Add(limit + 10*time.Minute)
	tok, err := c.db.CreateAPIToken(ctx, user.ID, codeStepTokenName, hash, plain[:12], &expires)
	if err != nil {
		return "", nil, fmt.Errorf("couldn't make a token for the step: %w", err)
	}
	revoke := func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := c.db.RevokeAPIToken(ctx, user.ID, tok.ID); err != nil {
			c.log.Warn().Err(err).Msg("code step: revoke token")
		}
	}
	return plain, revoke, nil
}

// watchCancel cancels ctx once someone cancels the run.
func (c *CodeRunner) watchCancel(ctx context.Context, runID string, cancel context.CancelCauseFunc) {
	t := time.NewTicker(c.pollEvery)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			r, err := c.db.GetJobRun(ctx, runID)
			if err == nil && r.Status == jobs.StatusCancelled {
				cancel(errCodeCancelled)
				return
			}
		}
	}
}

// ---- Jupyter Server REST and kernel channels ----

func (c *CodeRunner) request(ctx context.Context, method, path string, body any) (*http.Response, error) {
	var rd io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.base+path, rd)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "token "+c.token)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := c.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("the notebook server isn't reachable: %w", err)
	}
	return resp, nil
}

func (c *CodeRunner) notebook(ctx context.Context, path string) ([]byte, error) {
	resp, err := c.request(ctx, http.MethodGet, "/api/contents/"+escapePath(path)+"?type=notebook&format=text&content=1", nil)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotFound {
		return nil, fmt.Errorf("there is no notebook %s", strings.TrimPrefix(path, "projects/"))
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("the notebook server answered %s reading %s", resp.Status, path)
	}
	var model struct {
		Content json.RawMessage `json:"content"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&model); err != nil {
		return nil, fmt.Errorf("couldn't read the notebook: %w", err)
	}
	return model.Content, nil
}

func (c *CodeRunner) startKernel(ctx context.Context) (string, error) {
	resp, err := c.request(ctx, http.MethodPost, "/api/kernels", map[string]string{"name": "python3"})
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		return "", fmt.Errorf("the notebook server answered %s starting a kernel", resp.Status)
	}
	var k struct {
		ID string `json:"id"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&k); err != nil || k.ID == "" {
		return "", fmt.Errorf("the notebook server didn't start a kernel: %v", err)
	}
	return k.ID, nil
}

func (c *CodeRunner) interruptKernel(id string) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if resp, err := c.request(ctx, http.MethodPost, "/api/kernels/"+url.PathEscape(id)+"/interrupt", nil); err == nil {
		resp.Body.Close()
	}
}

func (c *CodeRunner) shutdownKernel(id string) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	resp, err := c.request(ctx, http.MethodDelete, "/api/kernels/"+url.PathEscape(id), nil)
	if err != nil {
		c.log.Warn().Err(err).Str("kernel", id).Msg("code step: shut down kernel")
		return
	}
	resp.Body.Close()
}

func (c *CodeRunner) dial(ctx context.Context, kernelID string) (*websocket.Conn, error) {
	u := c.base + "/api/kernels/" + url.PathEscape(kernelID) + "/channels?session_id=" + newID()
	u = "ws" + strings.TrimPrefix(u, "http")
	conn, _, err := websocket.Dial(ctx, u, &websocket.DialOptions{HTTPHeader: http.Header{"Authorization": {"token " + c.token}}})
	if err != nil {
		return nil, fmt.Errorf("couldn't connect to the kernel: %w", err)
	}
	conn.SetReadLimit(64 << 20) // plots and tables come back inline
	return conn, nil
}

func escapePath(p string) string {
	parts := strings.Split(p, "/")
	for i, s := range parts {
		parts[i] = url.PathEscape(s)
	}
	return strings.Join(parts, "/")
}

func newID() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}
