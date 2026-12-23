# OpenScale — working notes for Claude Code

OpenScale is a project-based data platform ("Databricks, but local") that
is becoming a product: customers self-host it, or we host one isolated stack
per customer, so their data never leaves their install. Inside one install:
organizations → members with roles → projects. An AI assistant comes on top.
The original plan lives in the Claude doc "OpenScale implementation plan";
this file is the short version a fresh session needs.

## Status (keep this section current)

| Phase | Status | Landed in |
| --- | --- | --- |
| 0 Safety net (CI, tests, sqlcheck, rules split) | done | PR #1 |
| 1 Projects (`/p/{slug}`, `/api/projects/{p}`) | done | PR #1 |
| 2 Datasets (upload / URL, fetch + ingest jobs) | done | PR #2 |
| 3 Query engine (DuckDB service, project SQL) | done | PR #2 |
| 4 Jobs, rules and pipelines as data; taxi → sample project | **done** (4e-2 deleted the taxi code and `legacy_taxi`) | 4a–4e-1: PRs #3–#9; 4e-2: `main` |
| 5 Saved queries + dashboards; streaming passthrough | **done** | 5a: PR #10; 5b: PR #11 |

Product phases (agreed 2026-12; auth moved ahead of the AI work, since the agent acts as a user):

| Phase | Status |
| --- | --- |
| A Finish generic: 4e-2, scope the last global routes | **done** |
| B Identity: users, organizations, roles, sessions, API tokens, forward-auth for Jupyter/MLflow/Grafana | **done** (API, screens, gateway forward_auth) |
| C Demo: seeded demo org, users per role, 3-4 sample projects, demo mode | **done** (`OPENSCALE_DEMO=true`, 4 samples, start-from-sample) |
| D Hardening + self-host packaging: scoped MinIO users, schedules, backups, installer | **done** (schedules, backups, scoped MinIO users, installer, pinned images, per-user appearance) |
| E AI: MCP read-only tools (old 6), suggestions (old 7), assistant (old 8), all acting as a user | **done** (MCP at `/api/mcp`, Suggestions, in-app Assistant) |
| F Hosted: one stack per customer, billing, SSO | in progress (GitHub/Google sign-in done; billing next; hosting later) |

Milestone 1 ("upload a CSV and query it") is complete on `main`.

### Redesign ("Blue hour", agreed 2026-12)
`DESIGN.md` is the design system; `PRODUCT.md` says who it is for. Done: tokens, shared components, sidebar, top bar,
notifications (`domains/notifications`: failed runs of the last 24 h + pending suggestions). There is one look: the 12
interface styles and shadow depth are gone (migration 0021). Home is done too: `domains/home/domain/jobs.ts` (pure:
cards, verdict, activity) over `GET .../home/jobs` (`db.ProjectHomeJobs`: every pipeline + one-off jobs of 7 days, one per
job and dataset). Every screen is done (2026-12-23). New screens start from
`shared/design-system`: `PanelHeader`, `Notice`/`Loading`/`Empty`, `Dialog`, `Tabs`, `Field`, `CopyBlock`, `os-table`, `os-list`; charts from
`domains/dashboards/ui/charts/ChartFrame.tsx`.
Colours come only from `tokens.css`; `RunButton` once per area, `Button` for the rest.

### Known follow-ups
- In local dev (Vite proxy) the embedded tools aren't behind forward auth; only the deploy gateway is.
- No email: invitations and reset links are shown to the admin to pass on.
- Column types: `datasets.column_types` (chosen, by name) overrides inference on every ingest
  (`openscale.ingest`); misfits become NULL and are counted in the profile. Columns tab, `PUT .../column-types`.
- SQL people write runs only after `duck.lockdown(con, project_id)`, which allow-lists the project's lake
  prefix; new code that runs their SQL must do the same. DuckDB is pinned because this depends on it.
- The worker runs `WORKER_CONCURRENCY` jobs at once (`worker/consumer.py`); a job that writes a dataset
  takes `db.lock_writes` first. Still one worker container (see its README's limitations).
- `/mlflow/` is for instance admins only: MLflow knows nothing of projects.
- Rules can read run variables via `getvariable('name')`, but no job sets any yet. The editor's Test
  runs without them, so such rules show 0 hits there.
- Pipelines are graphs: steps `{id, jobType, params, dependsOn}`; `pipelines.PlanRun` (pure) decides what
  starts next; after a failure nothing new starts. Declared `parameters` (each with a default) fill
  `{{params.x}}` / `{{run.date}}` in step params at run start (`POST .../run` `{"params": {...}}`) and reach
  jobs as `run_variables` (`getvariable()` in rules and SQL). The canvas editor is `@xyflow/react`.
  The orchestrator assumes one control-plane process (see its shortcut note).
- Code steps (`python`, `notebook`; `internal/coderun` pure, `api/code_runner.go`) run on the notebook
  server's kernels, driven by the control-plane, only when `JUPYTER_URL`/`JUPYTER_TOKEN` are set. They are
  pipeline-only and admin-only: saving one needs an instance admin, and each run acts as the person who
  saved the pipeline (`run_as`) with a "Pipeline step" token revoked when the step ends.
  `openscale.save(df, name)` writes a DataFrame back as an upload dataset (`replace=true` on the files route).
- Project files carry URL datasets, pipelines and saved queries (uploads and rules on derived datasets
  are left out); the NYC Taxi sample (`samples/nyc_taxi/project.json`) is one month.
- Installs that used the legacy `nyc-taxi` project keep it as an ordinary project (migration 0011);
  fresh installs start with no projects.
- Each Streaming tab opens its own Kafka reader (see the shortcut in `streaming/tail.go`).
- `etl-exposure/` is the original taxi pipeline, kept as reference only; nothing imports it.
- ML Workbench and Notebooks are native OpenScale screens; MLflow and Jupyter are only backends. ML:
  `internal/mlflow` reads `openscale/<slug>` runs, `/api/projects/{p}/ml/runs`; the browser never calls MLflow.
  Notebooks: our own editor (`domains/notebooks`: pure model + reducer in `domain/notebook.ts`, CodeMirror cells)
  on Jupyter Server's contents and kernel APIs at `/jupyter/api` (the one place the browser talks to a backend
  other than the control-plane; the dev proxy and gateway add Jupyter's token, and only instance admins get
  through). Each project's notebooks live in `projects/<slug>/` on the notebook server (bind-mounted
  `./notebooks`, in backups), in folders the sidebar tree makes, renames, deletes and moves by drag
  (`domain/tree.ts`); idle kernels stop after an hour. Kernels read project data with `openscale.notebook` (libs/openscale, installed in the jupyter
  image via the `libs` build context): `dataset(name)` pulls the Parquet parts from
  `GET /api/projects/{p}/datasets/{name}/files[/{part}]`, `sql()` uses the project query route. The editor runs
  `configure(project, token)` on every kernel start with a 12 h token from `POST /api/auth/notebook-token`
  (one "Notebooks" token per user, replaced each time); the kernel reaches the control-plane at `OPENSCALE_API_URL`.
  `remember()` leaves that token on the notebook server, so the same notebooks opened in JupyterLab itself read
  project data too, as the last person who used the editor. Jupyter sends no Cache-Control: always fetch it `no-store`.

## Layout

```
control-plane/   Go API. internal/{projects,datasets,jobs,sqlcheck,health} are pure + tested;
                 internal/db talks pgx; internal/api is chi handlers; db/migrations are numbered SQL.
worker/          Python job runner (Redis stream). Each jobs/*.py registers @job functions
                 (registry.py: schema, JobContext, the one status wrapper); runner.py runs every
                 run in its own `python -m job_child` process so cancel stops just that job.
                 Pure logic in datasets/, ml/features.py, jobs/outcome.py. tests/ run
                 with pandas only (test_runner starts real child processes; Linux/macOS).
query-engine/    FastAPI + DuckDB. query_engine/session.py is the sandbox; tests need duckdb.
libs/openscale/  Shared Python: lake paths, DuckDB connect/lockdown, readers, url_check, ingest.
gateway/         Caddy for deployments (docker-compose.deploy.yml): built frontend + every UI on one origin.
frontend/        React + Vite. domains/<name>/{domain,application,infrastructure,ui};
                 shared/project/ owns the current project; shared/layout/navigation.ts is the nav source of truth.
```

## Rules every change follows
- **Project first.** New tables carry `project_id`; new routes sit under `/api/projects/{projectId}`
  (`ProjectsHandler.Middleware` resolves id *or* slug); lake paths start with `projects/{id}/`.
- **Rows, not code.** Rules, transforms, charts and pipelines are data. A new Go struct or Python
  module per user artefact means it is not generic yet.
- **Browser → control-plane only.** `query-engine` has no host port; the assistant runs inside the control-plane.
- **Same origin, no `localhost`.** The browser uses paths on the page's own origin (`/api`, `/mlflow/`,
  `/jupyter/`, `/grafana/`, `/prometheus/`); `frontend/vite.config.ts` and `gateway/Caddyfile` route them.
  A new UI-facing service gets a route in both.
- **Agent reads freely, proposes writes.** Anything destructive waits for a person.
- **Test first.** Write the failing test, then the code. Pure logic goes in dependency-free
  packages; database code gets `internal/db` tests against a real Postgres (see Commands).

## Commands
```bash
docker compose up -d --build                      # whole stack; migrations run on control-plane start
docker compose -f docker-compose.yml -f docker-compose.deploy.yml up -d --build   # deployed: gateway on :80, needs .env
cd control-plane && go vet ./... && go test ./...
# DB tests (skipped without OPENSCALE_TEST_DSN; each test gets a throwaway database). No Go on the host? Run in a container:
docker run --rm --network openscale_default -e OPENSCALE_TEST_DSN='postgres://openscale:openscale@postgres:5432/openscale?sslmode=disable' -v "$PWD":/repo -w /repo/control-plane golang:1.26-alpine go test ./...
cd worker && pip install -e ../libs/openscale && python -m pytest
cd libs/openscale && python -m pytest ; cd ../../query-engine && python -m pytest
cd frontend && npm install && npm run lint && npx tsc -b && npm test
```

## Where to start
Phase F. Done: `/signup` behind `OPENSCALE_ALLOW_SIGNUP` (off: invitation only; `db.SignUp` gives a new
organization or joins pending invitations; SSO signs newcomers up the same way when on). Sign in with GitHub/Google (`internal/sso` pure flow; `api/sso_handler.go`; `db.SSOSignIn`
links by provider id, then verified email, then pending invitations; never a stranger; docs/sso.md). Licensing done
(`internal/license`: signed Ed25519 keys checked offline, plans + per-customer deals as data in
`licensing/plans.json`, `cmd/license` issues them; `api.Licensing.CheckSeat` guards every paid-role grant;
docs/licensing.md). The vendor signing key is at `~/.openscale/license-signing.key`, never in the repo. Next:
the billing portal. Billing, decided 2026-12-15: editors and up are paid seats, viewers free; self-host pays a yearly signed
license key checked offline; hosted pays a subscription (base per stack + seats); plans and per-organization
deals are data the owner can customise without code; provider Paddle or Stripe (owner leaning to the plan's
pick, Paddle as merchant of record). Hosting is parked. Phase E (AI acting as a user) is done: the MCP server at `/api/mcp` (`internal/mcp` is the pure protocol;
`api/mcp_handler.go` holds the tools). Each tool is an in-process request to the router with the caller's own
credentials (`api/replay.go`), so permissions are never duplicated; `aiSettings.access = "none"` hides a
project. Suggestions (`internal/suggestions`, `/api/projects/{p}/suggestions`, Suggestions screen): a proposal
is a kind + target + the body of the API request that applies it; Apply replays that request as the approver.
New kinds = a case in `Normalize` and `ApplyRequest`. Assistant (`api/assistant_handler.go`, Assistant screen):
one tool loop inside the control-plane over a provider (`assistant_claude.go`, anthropic-sdk-go; `assistant_groq.go`,
plain HTTP), running the same MCP tools as the signed-in user; trailing `NEXT:` lines become buttons (`assistant_next.go`) and
a proposal's card shows in the chat; off until a key is
saved in Settings → AI (`assistant_settings.go`; wins; instance admins in a browser only) or `OPENSCALE_ASSISTANT_API_KEY`/
`OPENSCALE_GROQ_API_KEY` is set, since its traffic leaves the install. Tests use a
fake Claude server (`assistant_test.go`). Next: Phase F (hosted, billing, SSO).

Phase D:
- Schedules: `pipelines.schedule` is cron in UTC (`internal/schedule`); the orchestrator claims due rows
  with `ClaimDuePipelines` (SKIP LOCKED).
- Backups: `scripts/backup.sh` / `restore.sh` (Postgres, lake buckets via the `lake-tools` compose
  profile, MLflow, notebooks).
- Install: `scripts/install.sh` writes `.env` (random secrets, never overwriting) and starts the deploy
  stack; `minio/init.sh` gives control-plane and worker (lake-write) and query-engine (lake-read) their
  own MinIO users.
- Every image is pinned to an exact version (`scripts/test-pinned-images.sh`, run in CI with
  `test-install.sh`). Shell tests against a running stack: `scripts/test-{backup,lake-users}.sh`.

## Samples and the demo (Phase C)
- `samples/<key>/project.json` are project files (internal/bundle); `internal/samples` loads them from
  `OPENSCALE_SAMPLES_DIR` (compose mounts `./samples` at `/samples`). Every sample must parse
  (bundle and samples tests) and should be checked end to end on a stack before it ships.
- `internal/demo` is the pure demo plan; `api.SeedDemo` applies it to an install with no users, and
  `api.RunPipelinesWhenReady` starts the pipelines once the fetches finish. Routes that would let a
  demo visitor lock others out or delete data carry `noDemo` in `router.go`.

- The public demo (https://azuriieal.github.io/openscale/, GitHub Pages via `.github/workflows/pages.yml`) is
  the real frontend over a recording: `frontend/src/demo` (`server.ts` pure replay, `install.ts` fetch/WebSocket,
  `record.mjs` records a demo install into `data/`). Whatever is recorded is public: only ever record a throwaway
  `OPENSCALE_DEMO=true` stack. A new API route a screen reads must be added to `record.mjs`.
- Every README's diagrams are drawn by `docs/make_diagrams.py` (CSS-animated SVG, one function each; the ones with
  figures read them from the recording). Change what one describes, and redraw it. Screenshots are in `docs/screens/`.

## Identity (Phase B)
- `internal/auth` is pure: roles (owner > admin > editor > viewer, per organization, applying to all
  its projects), `Allowed(role, action)`, `CanChangeMember`, argon2id, tokens (stored as sha256).
- Every `/api` route but `/api/auth/*` sits behind `requireUser`; `ProjectsHandler.Middleware` 404s
  non-members and puts the role in the context; routes add `require(auth.ActWrite)` etc. A new
  project route must state its role the same way. The frontend mirrors the rules in
  `shared/auth/rules.ts` and hides controls via `useCanWrite()`; the server is what enforces.
- The first account (setup) is the instance admin: Jupyter and container controls.
- Still global on purpose: `/api/system-health`, `/api/container-stats`, `/api/jobs/catalog`.
  `/api/appearance-settings` is per user (any role sets their own).

## Conventions
- Commit messages: imperative subject, body says *why*. One commit per slice, straight to `main`
  (the owner asked for no PRs, 2026-12-15).
- Go: `gofmt`; errors wrap sentinels (`db.ErrNotFound`, `projects.ErrInvalid`) and handlers map
  them to statuses in one `write*Err` helper per domain.
- Python: pure functions take a connection/session as a parameter; jobs return
  `(status, error, log_lines, rows_processed, metrics)`.
- TypeScript: gateways take `projectSlug` first; TanStack keys carry it second.
