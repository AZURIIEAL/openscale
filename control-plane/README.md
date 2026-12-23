# control-plane

The Go service behind the OpenScale console. It's the only thing the
browser talks to. It fronts Postgres, Redis, Kafka, MinIO and the Docker
daemon over a JSON/WebSocket API on `:8080`. It never runs a job itself:
it queues work for the Python [worker](../worker/README.md) and relays
the worker's live events back to the browser.

Stack: Go 1.26 · [chi](https://github.com/go-chi/chi) · pgx/v5 · go-redis/v9 ·
kafka-go · minio-go/v7 · Docker Engine SDK · nhooyr.io/websocket ·
Prometheus client_golang · zerolog · caarlos0/env.

![A job goes from the browser to the control-plane, to the Redis queue, to the worker, and its log lines come back the same way.](../docs/diagrams/job.svg)

## Run it

In the full stack it runs as the `control-plane` compose service. To run
it on the host instead, e.g. for quicker iteration:

```bash
docker compose up -d                  # backends
docker compose stop control-plane     # free :8080
cd control-plane
go run ./cmd/server
```

```bash
go build ./...
go vet ./...
gofmt -l .
```

Database migrations in [`db/migrations/`](db/migrations/) are embedded into
the binary and applied automatically on startup.

## Package map

```
cmd/server/          main: wires config, clients, hubs and the router; graceful shutdown
internal/
  api/               HTTP handlers + router.go (every route lives here). Thin: decode, call, encode
  auth/              Identity domain: roles and what they allow, passwords (argon2id), tokens, origin check, login limiter (pure, tested)
  config/            Env-var config (caarlos0/env)
  db/                The only pgx user: projects, datasets, job_runs, pipelines, saved queries, home stats, settings, migrations
  docker/            The only Docker SDK user: container inspect/stats/start/stop/restart
  health/            Pure domain types for service health (no I/O)
  jobs/              Pure domain types + rules for job runs and the job catalog (no I/O)
  lake/              The only minio-go user: dataset uploads and deletes
  metrics/           The only Prometheus client user: /metrics, HTTP middleware, job-run collector
  redis/             The only go-redis user: job request stream, live event pub/sub, control hashes
  streaming/         The only kafka-go user: topic listing and live topic tails
  datasets/          Dataset domain: name/URL rules, lake layout (pure, tested)
  bundle/            Project file format: parse/validate an import, build an export (pure, tested)
  queries/           Saved queries and their chart spec (pure, tested)
  projects/          Project domain: type, slug rules, create/update validation (pure, tested)
  queryengine/       HTTP client for the DuckDB query service (query-engine/)
  sqlcheck/          Single-SELECT check for the SQL editor (pure, tested)
  pipelines/         Pipelines: the step graph, parameters, and PlanRun, which decides what runs next (pure, tested)
  schedule/          Cron expressions into run times, in UTC (pure, tested)
  coderun/           Python and notebook pipeline steps, run on the notebook server's kernels (pure, tested)
  suggestions/       What an assistant may propose, and the request that applies it (pure, tested)
  mcp/               The Model Context Protocol, tools only (pure, tested)
  mlflow/            Read-only client for MLflow's runs
  sso/               The GitHub and Google sign-in flow (pure, tested)
  license/           Reads, checks and signs license keys (pure, tested)
  samples/, demo/    The sample projects, and what a demo install contains
  ws/                WebSocket hub relaying job events to /api/projects/{p}/ws/jobs/{id} subscribers
```

**The rule:** each external system has exactly one package that imports
its SDK. Handlers and domain packages work with plain structs from
`internal/jobs` and `internal/health`.

## API

Every route is registered in
[`internal/api/router.go`](internal/api/router.go).

![Four requests meet three checks: signed in, a member of the project's organization, a role that allows it. They end in 401, 404, 403 and 202.](../docs/diagrams/access.svg)

**Who may call what.** Everything under `/api` except `/api/auth/*` needs a
session cookie (`openscale_session`, from sign-in) or an API token
(`Authorization: Bearer osk_…`, made on the Account screen). Project routes
also need membership in the project's organization, else `404`; each states
the least role it needs: reads are open to viewers, changes need an editor,
`PATCH`/`DELETE` of the project an admin. Cookie-borne writes must come from
this origin or `FRONTEND_ORIGIN`. Container actions need an instance admin
and `OPENSCALE_INFRA_CONTROLS=true`.

| Method | Path | What it does |
|---|---|---|
| GET | `/api/auth/status` | `{setupRequired, user, orgs[{id,slug,name,role}], infraControls}` |
| POST | `/api/auth/setup` | First run only (`409` after): `{email, name, password, orgName}` creates the instance admin, owner of the first organization, and signs in |
| POST | `/api/auth/login` · `/api/auth/logout` | `{email, password}`; 5 failures per address and email in 15 minutes answer `429` |
| GET | `/api/auth/sso` · `/api/auth/sso/{provider}?next=` · `.../callback` | Providers set up (`[{name, label}]`, GitHub and Google, see [docs/sso.md](../docs/sso.md)) · send the browser to one · its return: signs in the account linked to the provider account, else the one with its verified email, else creates one from pending invitations; otherwise back to `/?sso_error=no_account\|unverified\|state\|provider\|cancelled` |
| POST | `/api/auth/signup` | Only with `OPENSCALE_ALLOW_SIGNUP=true` (else `404`; status reports `signupAllowed`), after setup (`409` before): `{email, name, password, orgName?}` makes an account that owns a new organization, or joins the ones that invited the email; `409` if the email has an account; 5 attempts an hour per address. With sign-up on, GitHub/Google sign-in signs newcomers up the same way |
| GET · PUT | `/api/license` | The install's license as applied now: `{status: community\|active\|grace\|expired, plan, customer, seatsUsed, seatLimit (0 unlimited), expiresAt, daysLeft, features, note}` · instance admins install a key `{key}` (`400` if it isn't signed by OpenScale). Giving someone a paid role (editor and up: invite, promote, sign up, create an organization) answers `402` when no seat is free. See [docs/licensing.md](../docs/licensing.md) |
| GET | `/api/auth/identities` | The provider accounts linked to the caller |
| PATCH | `/api/auth/me` · POST `/api/auth/password` | Rename; change password (ends the user's other sessions) |
| GET/POST/DELETE | `/api/auth/tokens[/{id}]` | The caller's API tokens; the token itself is returned once |
| GET · POST | `/api/auth/invitations/{token}[/accept]` | See an invitation; accept it (signed in as the invited address, or `{name, password}` to create the account) |
| POST | `/api/auth/password-resets/{token}` | `{password}` from a reset link; signs the user out everywhere |
| POST | `/api/auth/notebook-token` | Instance admins: a 12-hour token for notebook kernels, replacing the last one |
| GET | `/api/auth/check?resource=jupyter\|mlflow\|grafana\|prometheus` | The gateway's forward-auth probe: `200`, `401` (sign in) or `403` (Jupyter and MLflow are instance-admin only) |
| GET/POST | `/api/orgs` | The caller's organizations; create one (instance admins, or anyone with `OPENSCALE_ALLOW_ORG_CREATION`) |
| GET | `/api/orgs/{o}/members` | Members and roles |
| PATCH/DELETE | `/api/orgs/{o}/members/{userId}` | Change a role / remove (admins; never an owner unless you are one; the last owner stays). Anyone may remove themselves |
| POST | `/api/orgs/{o}/members/{userId}/password-reset` | A one-time reset link (24 h) |
| GET/POST/DELETE | `/api/orgs/{o}/invitations[/{id}]` | Pending invitations; `{email, role}` returns the link token (7 days) |
| GET | `/api/orgs/{o}/audit` | The organization's audit log, newest first |

Project and other routes:

| Method | Path | What it does |
|---|---|---|
| GET | `/healthz` | Liveness, returns `ok` |
| GET | `/metrics` | Prometheus metrics (see below) |
| GET | `/api/system-health` | Status of the nine watched containers |
| POST | `/api/services/{id}/start` · `/stop` · `/restart` | Container control (IDs: `minio`, `kafka`, `postgres`, `redis`, `prometheus`, `grafana`, `worker`, `jupyter`, `mlflow`) |
| GET | `/api/container-stats` | Per-container CPU/memory plus host totals |
| GET / POST | `/api/projects` | The caller's projects across their organizations, each with `orgId`, `orgName` and `role` · create one (`{"orgId", "name", "slug"?, "description"?}`; editors and up; `orgId` may be left out by members of one organization) |
| POST | `/api/projects/import?orgId=` | Create a project in that organization from a project file (`internal/bundle`, format `openscale/project@1`): its URL datasets (with rules, each fetch queued) and pipelines, in one transaction. `400` names the bad part, `409` if the slug is taken |
| GET | `/api/samples` | The sample projects that ship with the install |
| POST | `/api/projects/from-sample` | Create a project from one of them |
| GET | `/api/projects/{p}/export` | The project as a project file (attachment `{slug}.json`) |
| GET / PATCH / DELETE | `/api/projects/{p}` | One project · rename/describe/`aiSettings` · archive (runs are kept). `{p}` is the id **or the slug** everywhere below |
| GET | `/api/jobs/catalog` | Every job type the worker publishes: label, description, stage, `listed`, `requiresFeature`, `paramsSchema` |
| POST | `/api/projects/{p}/jobs/{type}/run` | Queue a job. Body = JSON params, validated against the type's `paramsSchema` (`400` if they don't fit or the project lacks the job's `requiresFeature`, `404` for a type not in the catalog). Returns the run (`202`) |
| GET | `/api/projects/{p}/jobs/runs?limit=&offset=` | Page of the project's runs, newest first, plus `hasMore`. Each run carries the job's `metrics` (validate's per-rule report, train's scores) |
| DELETE | `/api/projects/{p}/jobs/runs` | Delete the project's finished runs (queued/running are kept) |
| POST | `/api/projects/{p}/jobs/cancel-all` | Cancel the project's queued and running runs. Running jobs are stopped by the worker; the worker container keeps running |
| POST | `/api/projects/{p}/jobs/{id}/control` | Live control: `{"action": "cancel"}` for any running job; `pause` \| `resume` \| `setSpeed` (`"speedMultiplier": 1\|2\|3\|5\|10`) for a running `stream_dataset` |
| GET | `/api/projects/{p}/ws/jobs/{id}` | WebSocket: live `status`/`log` events for one of the project's runs (`404` before the upgrade for another project's run) |
| GET | `/api/projects/{p}/saved-queries` | The project's saved queries; those with a `chart` are its dashboard tiles |
| PUT / DELETE | `/api/projects/{p}/saved-queries/{name}` | Create or replace `{"sql", "chart"?: {"type": "line"\|"bar"\|"hbar"\|"number", "x"?, "y"}}` (`internal/queries`: one read-only statement, x required except for number) · delete |
| GET | `/api/projects/{p}/home/jobs` | Home's job cards: every pipeline, and one-off jobs of the last 7 days (one per job and dataset), each with its newest 14 runs: progress in steps, the failed step's own error, and `logRunId` for its log |
| GET | `/api/projects/{p}/home/stats` | Home: dataset/row/byte totals, pipeline and saved-query counts, job runs per day for 14 days (`runsByDay`, zeros included), `lastRunAt` |
| GET / POST | `/api/projects/{p}/datasets` | List datasets · create one: `multipart/form-data` (`name`?, `layer`?, `file`) streams the file to the lake and queues `dataset_ingest`; JSON `{"name"?, "layer"?, "url"}` queues `dataset_fetch` (download + ingest). Returns `202 {dataset, run}` |
| GET / DELETE | `/api/projects/{p}/datasets/{name}` | One dataset (schema, counts, status, error) · delete it and its lake files |
| POST | `/api/projects/{p}/datasets/{name}/files` | Add another raw file (multipart); the dataset is re-ingested. `409` for a derived dataset (a job's output) |
| GET | `/api/projects/{p}/datasets/{name}/preview?limit=20` | First rows, via the query engine |
| GET | `/api/projects/{p}/datasets/{name}/profile` | Per-column stats (stored at ingest; `?refresh=1` recomputes) |
| PUT | `/api/projects/{p}/datasets/{name}/rules` | Replace the quality rules, `{"rules": [{id, tier, when, note?, column?}]}`. Shape checked in `internal/datasets/rules.go`; for a ready dataset the query engine also checks each `when` binds. `400` names the bad rule |
| PUT | `/api/projects/{p}/datasets/{name}/column-types` | Replace the chosen column types, `{"types": {"code": "VARCHAR"}}` (`VARCHAR`, `BIGINT`, `DOUBLE`, `BOOLEAN`, `DATE`, `TIMESTAMP`); a column left out keeps its inferred type. `202 {dataset, run}`: the raw files are ingested again. `409` for a derived dataset or one still loading |
| POST | `/api/projects/{p}/datasets/{name}/rules/test` | Same body, saved or not: per-rule `hits` / `assigned` (removed) / `flagged` and the kept/rejected/quarantined totals over the whole dataset. Nothing is written; a bad rule is `200 {error}` |
| GET | `/api/projects/{p}/datasets/{name}/files[/{part}]` | The dataset's Parquet parts · download one (what `openscale.dataset()` reads in a notebook) |
| GET | `/api/projects/{p}/ml/runs[/{runId}]` | The project's training runs, read from MLflow |
| GET / POST | `/api/projects/{p}/pipelines` | List / create a pipeline: `{name, description, schedule?, parameters?, steps: [{id, jobType, params, dependsOn}]}`. Every step is checked against the job catalog and the project's features; 400 names the first bad step. `schedule` is a 5-field cron expression in UTC (`@daily`, `@hourly` etc. too; at most every 5 minutes, `""` = manual only). Responses add `scheduleText` and `nextRunAt`. The orchestrator starts due pipelines, skipping one whose last run is still going |
| PUT / DELETE | `/api/projects/{p}/pipelines/{name}` | Replace description, schedule and steps / delete (its runs stay) |
| POST | `/api/projects/{p}/pipelines/{name}/run` | Start a run, 202. Optional `{"params": {...}}` sets the pipeline's declared parameters for this run. See [How a pipeline runs](#how-a-pipeline-runs) |
| GET | `/api/projects/{p}/pipeline-runs[/{id}]` | Latest 20 runs (`?limit=` up to 100) / one run, each with its step jobs `[{stepIndex, runId, status}]` |
| POST | `/api/projects/{p}/pipeline-runs/{id}/cancel` | Stop the run and cancel its current jobs. `jobs/cancel-all` stops running pipelines too |
| POST | `/api/projects/{p}/query` | Read-only SQL over the project's datasets (DuckDB query engine; each dataset is a view named after it). Always `200`: `{columns, rows, rowCount, durationMs, truncated}` or `{error}`; capped at 500 rows |
| GET | `/api/projects/{p}/query/catalog` | The project's ready datasets as `{schema:"main", table, columns}` |
| GET | `/api/projects/{p}/streaming/topics` | The project's Kafka topics (`{slug}.*`, written by `stream_dataset`), `{topics, brokerReachable}` |
| GET | `/api/projects/{p}/streaming/ws?topic=` | WebSocket: a live tail of one of the project's topics from now on (`streaming.Client.Tail`): `{"type":"message","offset","value"}` per message, `{"type":"window","count","messagesPerSecond"}` every 2 s. `400` for a topic outside the project |
| GET / POST | `/api/projects/{p}/suggestions` | Proposed changes (`?status=pending\|applied\|dismissed`) · propose one (any role): `{kind: saved_query\|dataset_rules\|pipeline, target, title, rationale?, change}`, where `change` is the body of the request that applies it. 429 past 50 open per project |
| POST | `/api/projects/{p}/suggestions/{id}/apply` | Editors and up: sends the change as the caller (`PUT saved-queries/{target}`, `PUT datasets/{target}/rules`, `PUT` or `POST pipelines`). `422` with the reason if the project refuses it (it stays pending, `lastError` set); `409` once decided. Audited |
| POST | `/api/projects/{p}/suggestions/{id}/dismiss` | Editors and up, or whoever proposed it |
| GET | `/api/assistant` | Whether the in-app assistant is on, and with which providers |
| GET / PUT | `/api/assistant/settings` | Instance admins in a browser: the provider and its key. A key is tried with the provider before it's saved |
| GET / DELETE | `/api/assistant/keys/{provider}` | Instance admins in a browser: show a saved key (audited) · remove it |
| POST | `/api/projects/{p}/assistant` | Any role: `{messages: [{role: user\|assistant, text}]}` (alternating, starting and ending with the user, 40 max) → `{reply, steps: [{tool, input, error}]}`. Runs the MCP tools below as the caller in a loop with the Claude API or Groq (12 rounds max). 404 when off, 403 when the project's AI access is off |
| POST | `/api/mcp` | MCP server (streamable HTTP, JSON answers, no sessions) for AI assistants, as the caller: read-only tools `list_projects`, `project_overview`, `list_datasets`, `describe_dataset`, `run_query` (200 rows max), `list_saved_queries`, `list_pipelines`, `recent_runs`, plus `propose_change` and `list_suggestions`. Each tool is a request to this API with the caller's credentials. Projects whose `aiSettings.access` is `"none"` are hidden |
| GET / PUT | `/api/appearance-settings` | The caller's own theme and UI settings (`themeOverride`, `accentId`, `chartStyle`, `uiScale`); the install's default until they choose. Any role; 400 for values out of range |

Every route under `/api/projects/{p}` goes through
`ProjectsHandler.Middleware` (`internal/api/projects_handler.go`), which
resolves the id or slug once, answers `404` for an unknown project, and puts
it in the request context -- the one place project scoping is enforced.

Job types come from `control_plane.job_definitions`, which the worker
fills at startup from its `@job` registry (see the
[worker README](../worker/README.md#adding-a-job)); this service only reads
it. `jobs.Definition.ValidateParams`
([`internal/jobs/definitions.go`](internal/jobs/definitions.go)) checks a
run's params against the schema: no unknown keys, required fields present,
values of the declared type within their bounds, `gte` pairs in order.
Numbers must be JSON numbers, not strings.

```bash
curl localhost:8080/api/jobs/catalog
curl localhost:8080/api/projects
curl -X POST localhost:8080/api/projects/my-project/jobs/validate/run -d '{"dataset":"orders","output":"orders_clean"}'
curl 'localhost:8080/api/projects/my-project/jobs/runs?limit=5'
```

## Job lifecycle

1. `Run` inserts a `control_plane.job_runs` row (`queued`), then `XADD`s
   `{job_id, job_type, params, submitted_at}` onto the Redis Stream
   `openscale:jobs:requests`. If the enqueue fails, the row is marked
   `failed` right away.
2. The worker takes the job, marks it `running`, runs it in a child
   process, and publishes `{"job_id","type":"status"|"log",...}` events on
   the `openscale:jobs:events` channel.
3. `internal/ws`'s hub fans those events out to every
   `/api/projects/{p}/ws/jobs/{id}` subscriber. Each new WebSocket is first sent the
   run's current row from Postgres, and closed right away if the run has
   already finished.
4. The worker writes the final status (`succeeded`, `partial`, `failed`,
   `cancelled`), the full log, `rows_processed` and metrics to Postgres,
   which is the system of record. A run already marked `cancelled` stays
   cancelled.

Cancelling writes `cancelled` into the run's Redis hash
`openscale:jobs:{id}:control`, through `/control` for one run or
`cancel-all` for a project. `cancel-all` also marks the rows `cancelled`
straight away. The worker's runner watches the flag and stops that run's
process (see the worker README). `stream_dataset` also reads `paused` and `speed`
from the same hash.

## How a pipeline runs

![A pipeline runs step by step, with independent steps at the same time. In a second run one step fails: the step already running finishes, and nothing new starts.](../docs/diagrams/pipeline.svg)

`pipelines.PlanRun` is a pure function: given the steps and the status of each
one's job, it says which steps to queue now, or how the run ended. The
orchestrator (`internal/api/orchestrator.go`) asks it every 2 seconds for every
running pipeline and does what it says. All state is in Postgres.

- A step is queued once every step in its `dependsOn` has succeeded (`partial`
  counts). Steps queued together run side by side, as far as the worker has room.
- After a failure or a cancel nothing new is queued, and the run ends when the
  jobs already queued or running have ended.
- `{{params.x}}` and `{{run.date}}` in a step's params are filled in when the
  run starts. SQL and rules can also read parameters with `getvariable('x')`.
- Python and notebook steps run on the notebook server, never in the worker,
  as the person who saved the pipeline.
- The orchestrator assumes one control-plane process.

## Configuration

| Var | Default (host run) | In compose |
|---|---|---|
| `PORT` | `8080` | |
| `FRONTEND_ORIGIN` | `http://localhost:5173` | CORS origin and WebSocket origin check |
| `DOCKER_HOST` | SDK default (local socket) | socket mounted read-only |
| `POSTGRES_DSN` | `postgres://openscale:openscale@localhost:5432/openscale?sslmode=disable` | `@postgres:5432` |
| `REDIS_ADDR` | `localhost:6379` | `redis:6379` |
| `KAFKA_BROKER` | `localhost:29092` | `kafka:9092` |
| `MINIO_ENDPOINT` | `http://localhost:9000` | `http://minio:9000` |
| `MINIO_ACCESS_KEY` / `MINIO_SECRET_KEY` | `minioadmin` / `minioadmin` | Compose gives it its own user, `openscale-control-plane` (lake read/write, `minio/init.sh`) |
| `QUERY_ENGINE_URL` | `http://localhost:8090` | `http://query-engine:8090` (no host port, so a host-run control-plane can't reach it) |
| `MLFLOW_URL` | `http://localhost:5000` | `http://mlflow:5000` |
| `JUPYTER_URL` / `JUPYTER_TOKEN` | empty: Python and notebook steps are off | the `jupyter` service |
| `MAX_UPLOAD_BYTES` | `2147483648` (2 GiB) | |

The `OPENSCALE_*` settings (sign-up, single sign-on, demo mode, license, AI
providers, cookies) are listed with comments in
[`internal/config/config.go`](internal/config/config.go) and
[`.env.example`](../.env.example).

## Metrics

`GET /metrics` serves a dedicated registry
([`internal/metrics`](internal/metrics/metrics.go)):

| Metric | Labels | Notes |
|---|---|---|
| `openscale_http_requests_total` | `method`, `route`, `status` | `route` is the chi pattern (`/api/projects/{projectId}/jobs/{id}/control`), so label count stays bounded |
| `openscale_http_request_duration_seconds` | `method`, `route` | Histogram; WebSocket upgrades excluded |
| `openscale_job_runs` | `job_type`, `status` | Gauge, read from Postgres on each scrape |
| `go_*`, `process_*` | | Go runtime and process stats |

## Adding things

**A new endpoint:**
1. Add or extend a handler in `internal/api/`, keeping it to decoding the
   request, calling a method, and encoding the result.
2. Put any SQL in `internal/db` (or Redis, Kafka or MinIO calls in their
   own package).
3. Register the route in `router.go`.
4. Add the matching gateway method in the frontend domain that uses it.

**A new job type:** no change here. Write one `@job` function in
`worker/jobs/` (see the [worker README](../worker/README.md#adding-a-job));
the worker publishes it, and this service and the frontend read it from
the catalog.

**A new migration:** add `db/migrations/000N_description.sql`. It's applied
in filename order on the next startup. `db/queries/*.sql` + `sqlc.yaml`
describe the queries in sqlc format, but `internal/db` is currently
hand-written against pgx (see the note at the top of `internal/db/db.go`).

## Tests

```bash
go test ./...
```

The packages marked pure above have table-driven tests that need nothing else.
Handlers and `internal/db` are tested against a real Postgres, each test in its
own throwaway database. Those tests are skipped unless `OPENSCALE_TEST_DSN` is
set; the [root README](../README.md#development) has the command. CI
(`.github/workflows/ci.yml`) runs everything on every push.
