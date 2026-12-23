# OpenScale

[![CI](https://github.com/AZURIIEAL/openscale/actions/workflows/ci.yml/badge.svg)](https://github.com/AZURIIEAL/openscale/actions/workflows/ci.yml)
[![Live demo](https://github.com/AZURIIEAL/openscale/actions/workflows/pages.yml/badge.svg)](https://azuriieal.github.io/openscale/)

A data platform that runs on your own machine: pipelines, SQL, notebooks,
dashboards, machine learning and streaming in one place, started with one
`docker compose up`. It does the job people reach for Databricks for, and your
data never leaves your install, unless you switch on the optional AI assistant,
which sends what it reads to Claude or Groq.

**[Open the live demo](https://azuriieal.github.io/openscale/)** · [Run it yourself](#quickstart) · [How it works](#how-it-works)

![A real pipeline run: six months of New York taxi trips are cleaned side by side, then summarised into six tables, and the trips-by-hour chart fills in as its table finishes.](docs/diagrams/hero.svg)

That is a real run, replayed: 24 million raw taxi trips, cleaned and summarised
on one PC. The diagram is drawn from the run's own times and row counts.

## What it looks like

| | |
|---|---|
| ![Home: a one-line verdict on the last 24 hours and a card for each job](docs/screens/home.png) | ![SQL Editor: a query above its results, with saved queries beside them](docs/screens/sql.png) |
| **Home** says whether your work succeeded, and why not | **SQL Editor** queries every dataset with DuckDB |
| ![Pipelines: a graph of steps, each with its status](docs/screens/pipelines.png) | ![Dashboards: charts of daily fares, busiest zones and payment types](docs/screens/dashboards.png) |
| **Pipelines** run jobs as a graph, by hand or on a schedule | **Dashboards** chart your saved queries |
| ![A notebook that lists the largest datasets, then queries the busiest hours](docs/screens/notebooks.png) | ![ML Workbench: training runs compared by score](docs/screens/ml.png) |
| **Notebooks** load any dataset with one line of Python | **ML Workbench** compares the models you train |
| ![Data Catalog: a dataset's quality rules, each a SQL condition](docs/screens/catalog.png) | ![Streaming: messages per second and the newest rows of a Kafka topic](docs/screens/streaming.png) |
| **Data Catalog** holds your datasets, their columns and their rules | **Streaming** sends a dataset through Kafka and shows it arrive |
| ![Assistant: an answer about earthquakes per year, with the query it ran](docs/screens/assistant.png) | ![Dashboards in the light theme: earthquakes and renewable energy](docs/screens/light.png) |
| **Assistant** answers from your data, and shows how | **Light or dark**, with your own accent colour |

It works on a phone too:

<img src="docs/screens/phone.png" width="260" alt="Home on a phone: all 10 jobs succeeded, with a card for each job">

Bring your own data: upload a file or point at a URL, write quality rules as
SQL, chain jobs into pipelines, chart the results and train a model. There are
people, roles and separate projects, and a project can be exported to a file and
imported elsewhere.

### The live demo

[The demo](https://azuriieal.github.io/openscale/) is the real frontend playing
back a recording of a real install, all on public data. Look around, press
**Run** on a pipeline and watch the recorded run play again, or sign out and come
back as a viewer to see what a role changes. It has no server behind it, so it
can't run new SQL or keep changes. How it's made: [`frontend/src/demo`](frontend/README.md#the-live-demo).

---

## Contents

- [What it looks like](#what-it-looks-like)
- [Quickstart](#quickstart)
- [First run: load some data](#first-run-load-some-data)
- [Services, ports and logins](#services-ports-and-logins)
- [What's built](#whats-built)
- [How it works](#how-it-works)
- [Architecture](#architecture)
- [Observability](#observability)
- [Repo layout](#repo-layout)
- [Development](#development)
- [Troubleshooting](#troubleshooting)
- [Deploying](#deploying)
- [Demo mode](#demo-mode)
- [Backups](#backups)
- [AI assistants (MCP)](#ai-assistants-mcp)
- [Security](#security)
- [Design principles](#design-principles)

---

## Quickstart

**Prerequisites:** Docker with Compose v2+ and about **8 GB of free RAM**.
The stack idles at about 4 GB, and Spark jobs need more. Node.js 20+ and
Go 1.26+ are only needed if you want to run the frontend or control-plane
outside Docker.

```bash
git clone https://github.com/AZURIIEAL/openscale.git
cd openscale
docker compose up -d --build
```

The first build takes a few minutes, mostly the Spark worker image. Then:

```bash
docker compose ps                     # every service should be running
docker compose logs -f control-plane  # wait for "control-plane listening"
```

Open **http://localhost:5173**. The first visit asks you to **create the
first account**: it owns your organization and administers the install.
A fresh install has no projects, so you then land on **New project**; the
project switcher in the top bar creates and switches projects (every
project screen is `/p/{slug}/...`). Invite other people from **Members**.

Want to look around with data and several users already there? Start it
as a demo instead: `OPENSCALE_DEMO=true docker compose up -d --build` on a
fresh database (see [Demo mode](#demo-mode)).

> If the build fails with `pip`/`npm`/`go` timeouts or DNS errors, your
> network doesn't get along with Docker's build network. Run
> `scripts/build-images.sh` then `docker compose up -d` instead. See
> [Troubleshooting](#troubleshooting).

To stop it:

```bash
docker compose down      # stop, keep all data
docker compose down -v   # stop and delete every volume (Postgres, MinIO, Redis, Grafana, Prometheus)
```

## First run: load some data

A fresh stack starts empty. Either create a project and upload a CSV in
**Data Catalog**, or start from a sample (**New project → Start from a
sample**). Four ship in [`samples/`](samples/), all public data:

| Sample | Data | Pipeline |
|---|---|---|
| World CO2 emissions | Our World in Data, every country since 1750 (56k rows) | rules split countries from regions; global trend, latest emitters, decades |
| Gapminder: wealth and health | 142 countries, 1952-2007 | population-weighted continent and world figures |
| Palmer penguins | 344 penguins | drops `NA` rows, types the columns, trains a species classifier (~95% accuracy) |
| NYC Taxi | one month of yellow-cab trips (3M rows) | quality rules, four Gold tables, a fare model |

1. Create the project from a sample.
2. Wait for its datasets to fetch (Data Catalog shows them flip to *ready*;
   needs internet access).
3. **Pipelines → Run** its pipeline: seconds for the small samples, about a
   minute for the taxi month.

Each run streams its status and logs live. Afterwards the Home and
Dashboards screens fill in, the SQL Editor can query every table, and
**Streaming** can send any dataset through Kafka.

## Services, ports and logins

The credentials are **local development defaults**. To let other people
use OpenScale, see [Deploying](#deploying), not these ports.

| Service | URL / address | Login |
|---|---|---|
| **OpenScale console** | http://localhost:5173 | your OpenScale account (the first visit creates it) |
| Control-plane API | http://localhost:8080 (`/healthz`, `/metrics`, `/api/*`) | session cookie or `Authorization: Bearer osk_…` API token |
| Grafana | http://localhost:3000/grafana/ | `admin` / `admin`; anonymous users can view |
| Prometheus | http://localhost:9090/prometheus/ | none |
| MinIO console | http://localhost:9101 | `minioadmin` / `minioadmin` |
| MinIO S3 API | http://localhost:9000 | same |
| JupyterLab (the same notebooks, under `projects/<project>/`) | http://localhost:8888/?token=openscale-dev | token `openscale-dev` |
| MLflow | http://localhost:5000 | none |
| Postgres | `localhost:5432`, db `openscale` | `openscale` / `openscale` |
| Redis | `localhost:6379` | none |
| Kafka | `localhost:29092` (in-network: `kafka:9092`) | none |

The Postgres, Redis and Kafka exporters have no host ports. Only
Prometheus reads them.

The console's dev server also proxies `/api`, `/mlflow/`, `/jupyter/`,
`/grafana/` and `/prometheus/` to those services, so the browser only ever
needs port 5173. That's what lets another machine on your network use
OpenScale at `http://<this machine's IP>:5173`, embedded tools and console
links included.

## What's built

Every screen below is backed by a real control-plane endpoint or an
embedded real service, not mock data. The caveats are the real limits.

| Screen | What's real | Limits |
|---|---|---|
| **Home** | A one-line verdict on the last 24 hours, a card for every pipeline and one-off job with its recent runs, recent activity, then the project's figures, runs per day, container CPU and memory, services and AI access | One-off jobs stay for 7 days |
| **Pipelines** | Triggers the real job queue end to end (control-plane → Redis → worker → Postgres), live status and logs over WebSocket, run forms generated from the job catalog, Stop all (stops just the jobs' processes, not the worker) | |
| **Pipelines as data** | Draw a graph of jobs on a canvas (each step a catalog job, or Python or a notebook for instance admins) with parameters and an optional schedule; Run hands it to the control-plane's orchestrator, which queues each step once the ones it depends on succeed and keeps its state in Postgres, so it survives a control-plane restart. Stop cancels the run and its current jobs | The worker runs two jobs at once by default (`WORKER_CONCURRENCY`) |
| **SQL Editor** | Read-only `SELECT`/`WITH` over the project's datasets (DuckDB, see *SQL over the lake*), schema browser, query history, saved queries | |
| **Data Catalog** | The project's datasets: upload or fetch, schema, preview, column profile, quality rules | Lineage is recorded per derived dataset but not drawn yet |
| **Streaming** | The `stream_dataset` job sends any dataset's rows, one JSON message each, to the Kafka topic `{project}.{dataset}` at a set rate. The Streaming screen starts it, lists the project's topics and tails the selected one live over WebSocket (newest rows as a table, messages/sec), with Pause, Resume and Stop | A tail starts at "now" |
| **Dashboards** | The project's charted saved queries (see below). Chart style and theme are each person's choice | |
| **ML Workbench** | The project's training runs, their metrics and parameters, read from MLflow through the control-plane | |
| **Notebooks** | OpenScale's own notebook editor on Jupyter kernels, with the project's notebooks in folders and its datasets one call away (`openscale.dataset(name)`) | Instance admins only |
| **Infrastructure** | Docker inspection of nine services, with start/stop/restart | |
| **Assistant** | A chat that answers from the project's data with Claude or Groq, as the person asking | Off until an admin adds a key; [data leaves the install](#the-in-app-assistant) |
| **Suggestions** | Changes proposed by an AI assistant, each with Apply and Dismiss | Saved queries, quality rules and pipelines |
| **Members** | The organization's people and roles, invitations and audit log | No email is sent: you pass on the links |
| **Settings** | Appearance (theme, accent, chart style, text size) for each person; the AI provider and its key, and the license, for the install | |
| **Search (⌘K / Ctrl+K)** | Live search across screens, job types, datasets and recent runs; picking a result opens that item directly | |
| **Projects** | Create, switch and archive projects; everything is per project; `/` remembers the last one | |
| **Datasets** | Upload a CSV/TSV/Parquet/JSON file (streamed to the lake) or give a URL; the worker converts it to Parquet, infers the schema and profiles every column. A wrongly guessed type can be changed on the Columns tab: the files are read again, and values that don't fit are left empty and counted | One Parquet part per dataset |
| **Quality rules** | Each dataset's Rules tab: SQL conditions that reject, quarantine, flag or just count rows, in priority order. Save checks every condition against the data; Test shows per rule how many rows match and would be removed. The `validate` job applies them, and a `quality_gate` step stops a pipeline when a dataset doesn’t look right | |
| **Project files** | The download icon next to the project switcher exports a project's definition (URL datasets with their rules, pipelines and saved queries) as JSON; **New project** imports one. [`samples/nyc_taxi/project.json`](samples/nyc_taxi/project.json) is the taxi lakehouse built only from generic jobs: import it, wait for `trips` and `zones` to fetch, then run its `taxi` pipeline (Silver, four Gold tables, a fare model; about a minute for January 2025) | No data in the file: uploaded datasets are left out, derived ones are rebuilt by running the pipelines |
| **Saved queries and dashboards** | In the SQL Editor, name a query and save it; pick a chart (line, bars, ranked bars, number) with its x and y columns to put it on the project's **Dashboards** screen, which runs each tile's query when it opens. Saved queries travel in project files, so the taxi sample brings its dashboard | |
| **SQL over the lake** | The SQL Editor runs DuckDB over a project's datasets (each a view named after it) through the internal `query-engine` service, in a sandbox that can open the project's own files and nothing else, with a per-query timeout | |

**Not built yet:** enterprise SSO (SAML), the billing portal (licenses are issued with a command for now). See [`ideas/vision-and-roadmap.md`](ideas/vision-and-roadmap.md).

## How it works

Every picture in this section that shows figures uses real ones, from the runs
in the [live demo](#the-live-demo).

### From a file to a dataset

Upload a CSV, TSV, Parquet or JSON file, or give a URL. The original is kept as
it came. The worker turns it into Parquet, works out what type each column is,
and measures every column.

![A penguins file is loaded. One NA makes the bill length column text. After choosing number for that column, the file is read again and the NA becomes an empty value.](docs/diagrams/dataset.svg)

### Quality rules

A rule is a SQL condition that marks a bad row, and what to do with it: drop
it, set it aside in a file, mark it, or only count it. Rules run in order.

![Taxi trips fall past seven rules. Of 3,475,226 trips, 144,078 with a negative fare and 24,464 without passengers are set aside, 2,051 that end before they start are dropped, and 3,304,150 are kept.](docs/diagrams/rules.svg)

**Test** in the editor counts what each rule would catch before you save it.

### Pipelines

A pipeline is a graph of jobs. Draw it on a canvas, then run it by hand or on a
schedule. Its state is in Postgres, so a restart carries on where it stopped.

![A pipeline runs step by step, with independent steps at the same time. In a second run one step fails: the step already running finishes, and nothing new starts.](docs/diagrams/pipeline.svg)

### Models

Pick a dataset, the column to predict and the columns to learn from. Each run
is scored on rows it never saw and kept, so you can see what helped.

![Three models of Californian house prices. Income alone scores 0.42, adding the location 0.79, and adding facts about the house 0.82, with an average error of 29,233 dollars.](docs/diagrams/training.svg)

### Notebooks

`openscale.dataset("rides")` gives you a DataFrame, and `openscale.save(df, "name")`
turns one back into a dataset. The notebook asks the control-plane as you, and
never holds the keys to the lake.

![A notebook reads a dataset through the control-plane as a DataFrame, then saves a result, which the worker ingests like an upload.](docs/diagrams/notebook.svg)

### Streams

![The worker sends rows to a Kafka topic one at a time. A tab that was open shows them all, and a tab opened later shows only what arrives from then on.](docs/diagrams/stream.svg)

## Architecture

![The browser talks to the control-plane, which hands work to the query engine and the worker. They read and write the data lake. Postgres, Kafka, Jupyter, MLflow, Prometheus and Grafana run beside them, all inside your machine. An AI provider is outside, and used only if you add a key.](docs/diagrams/architecture.svg)

**The browser only talks to the control-plane.** The frontend never
reaches Postgres, Redis, Kafka, MinIO or Docker directly. Every data source
sits behind the Go control-plane's HTTP/WebSocket API. Inside the
control-plane, each backend has its own package (`internal/db`,
`internal/redis`, `internal/streaming`, `internal/lake`, `internal/docker`),
and no other package imports that backend's SDK.

**Long-running work goes through a queue.** The control-plane never runs
a job itself. It records the run in Postgres and queues it in Redis; a worker
takes it, reads and writes Parquet in the lake, and sends each log line back as
it happens:

![Run goes from the browser to the control-plane, to the Redis queue, to the worker. The worker reads Parquet from the lake, sends log lines back through Redis and the control-plane to the browser, writes a new dataset, and reports success.](docs/diagrams/job.svg)

The worker runs two jobs at a time (`WORKER_CONCURRENCY`), and the rest wait in
the queue. This is the taxi run from the top of the page again:

![Two rows of bars fill from left to right as 13 real jobs run two at a time over 35 seconds, while a counter shows how many are waiting.](docs/diagrams/workers.svg)

A run's final status and full log are kept in Postgres. Streams work the same
way in the other direction: `stream_dataset` sends rows to the Kafka topic
`{project}.{dataset}`, and the control-plane relays that topic to the browser.

The details live in the component READMEs:
[control-plane](control-plane/README.md) · [worker](worker/README.md) ·
[frontend](frontend/README.md) · [query-engine](query-engine/README.md) ·
[shared Python library](libs/openscale/README.md).

## Observability

Prometheus scrapes every part of the stack every 15s, and Grafana comes
provisioned with the datasource and two dashboards in an **OpenScale**
folder.

| Prometheus job | Source | Main metrics |
|---|---|---|
| `control-plane` | `control-plane:8080/metrics` | `openscale_http_requests_total`, `openscale_http_request_duration_seconds` (per chi route pattern), `openscale_job_runs{job_type,status}` (read from Postgres at scrape time), Go runtime |
| `postgres` | `postgres-exporter` | `pg_up`, database size, connections, commits/rollbacks, tuple reads/writes |
| `redis` | `redis-exporter` | memory, clients, commands by type, keys |
| `kafka` | `kafka-exporter` | brokers, per-topic offsets (messages/s) |
| `minio`, `minio-bucket` | MinIO's built-in `/minio/v2/metrics/*` | lake size and objects, S3 requests/errors/traffic, health |
| `prometheus` | itself | |

Dashboards:

- **OpenScale · Control plane & pipelines**
  (http://localhost:3000/grafana/d/openscale-control-plane): API request rate,
  5xx %, p95 latency per route, runtime stats, and job runs by type and
  status.
- **OpenScale · Infrastructure**
  (http://localhost:3000/grafana/d/openscale-infrastructure): up/down per backend,
  then MinIO, Postgres, Redis and Kafka sections.

The **Infrastructure** screen shows which services are up, and lets an admin start,
stop and restart them:

![Infrastructure: nine services, all up](docs/screens/infrastructure.png)

The config lives in [`observability/`](observability/): the scrape config
is in `prometheus/prometheus.yml`, and the datasource and dashboard JSON
are in `grafana/provisioning/`. Dashboards are loaded from files, so to
change one permanently, edit the JSON (or export it from Grafana into
that folder) and run `docker compose restart grafana`.

## Repo layout

```
control-plane/   Go API: cmd/server + one internal/ package per concern (see its README)
frontend/        React 19 + TypeScript + Vite console, one DDD-style domain per screen
worker/          Python job worker: fetch and ingest, validate, quality gates, SQL transforms (DuckDB or Spark), training, streams
query-engine/    FastAPI + DuckDB: the SQL editor's sandboxed engine (no host port)
libs/openscale/  Python shared by the worker, query-engine and notebooks: lake paths, DuckDB lockdown, rule engine
samples/         Four sample projects, as project files
jupyter/         Notebook server image (behind the Notebooks screen)
notebooks/       Each project's notebooks, in projects/<slug>/
observability/   Prometheus scrape config + Grafana datasource/dashboards
scripts/         Install, back up, restore, build images, and the tests of those
licensing/       License plans, as data
minio/           Creates the lake bucket and each service's own MinIO user
ideas/           Vision, roadmap, and tech-stack decision records
etl-exposure/    The original standalone taxi pipeline the sample came from: reference only, nothing imports it
docs/            Guides and README pictures; `python docs/make_diagrams.py` redraws the diagrams
gateway/         Caddy config + image for deployments: the built console, every UI under one origin, forward auth for the tools
docker-compose.yml          The whole stack as one "openscale" compose project
docker-compose.deploy.yml   Layered on top to deploy: adds the gateway, keeps every other port on 127.0.0.1
```

## Development

| Component | Run it | Docs |
|---|---|---|
| Frontend | Runs in Docker with hot reload already; or `cd frontend && npm install && npm run dev` after `docker compose stop frontend` | [frontend/README.md](frontend/README.md) |
| Control-plane | `cd control-plane && go run ./cmd/server` after `docker compose stop control-plane` | [control-plane/README.md](control-plane/README.md) |
| Worker | Rebuild after changes: `docker compose up -d --build worker` | [worker/README.md](worker/README.md) |

The frontend container bind-mounts `./frontend`, so UI edits hot-reload
with no rebuild. Go and Python changes need their image rebuilt.

**Job types are defined once**, as `@job` functions in
[`worker/jobs/`](worker/jobs/). The worker publishes them at startup; the
control-plane serves the catalog (`GET /api/jobs/catalog`) and validates
run params against each job's schema, and the Pipelines screen renders its
run forms from it. See [worker/README.md](worker/README.md#adding-a-job).

Routes are the one list still kept in sync by hand:
[frontend/src/app/router.tsx](frontend/src/app/router.tsx) and
[frontend/src/shared/layout/navigation.ts](frontend/src/shared/layout/navigation.ts).

Tests run in CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)):
`go test ./...` in `control-plane`, `python -m pytest` in `worker`,
`libs/openscale` and `query-engine`, and `npm test` (vitest) plus `tsc -b`
in `frontend`. The control-plane's database tests run against a real
Postgres when `OPENSCALE_TEST_DSN` is set (each test gets its own
throwaway database) and are skipped otherwise:

```bash
docker run --rm --network openscale_default \
  -e OPENSCALE_TEST_DSN='postgres://openscale:openscale@postgres:5432/openscale?sslmode=disable' \
  -v "$PWD":/repo -w /repo/control-plane golang:1.26-alpine go test ./...
```

## Troubleshooting

**`pull access denied for minio/minio`.** MinIO stopped publishing public
images. The compose file already uses the community builds `pgsty/minio`
and `pgsty/mc`. Pull the latest repo.

**Build fails with `Read timed out` (pip), `ETIMEDOUT` (npm) or
`dial udp ... network is unreachable` (go).** Containers can't reach the
internet reliably during the build, usually because of an MTU or IPv6
mismatch between Docker's bridge network and your connection. Build
on the host's network instead:

```bash
scripts/build-images.sh            # all images; or name some: scripts/build-images.sh worker
docker compose up -d               # no --build, so compose uses those images
```

(Adding `network: host` to the compose file doesn't help: Compose builds
through Buildx Bake, which refuses host networking without an `--allow`
flag that `docker compose` can't pass.)

**A port is already in use.** Change the left side of that service's
`ports:` mapping in `docker-compose.yml`. If you move the control-plane or
frontend ports, only the host side changes: the frontend reaches the
other services over the compose network.

**Another machine on the network can't open it.** Use
`http://<this machine's IP>:5173`, and allow port 5173 through this
machine's firewall.

**A Spark transform dies or the worker restarts mid-job.** Spark's driver
gets `SPARK_DRIVER_MEMORY=6g` by default (set on the `worker` service).
Lower it on a smaller machine, or use the DuckDB engine.

**Home and Dashboards are empty.** The project has no datasets or saved
queries yet. See [First run](#first-run-load-some-data).

**A Grafana dashboard says "No data" everywhere.** Check that its targets
are up at http://localhost:9090/prometheus/targets. A tab opened before a dashboard
was renamed or removed keeps showing the old layout; reload it.

**Don't run `etl-exposure/docker-compose.yml` at the same time.** It uses
the same container names.

## Deploying

`docker-compose.deploy.yml` turns the stack into something other people can
use from anywhere. It adds a **gateway** (Caddy) that is the only thing
listening on the network:

- it serves a production build of the console;
- it puts the API, MLflow, Jupyter, Grafana and Prometheus under the same
  address (`/api`, `/mlflow/`, `/jupyter/`, `/grafana/`, `/prometheus/`), so
  every screen and link works on any domain or IP;
- it lets people into Grafana and Prometheus only when they are signed in to
  OpenScale, and into Jupyter and MLflow only when they administer the
  install: MLflow has no idea of projects, and members see their own
  project's runs in the ML Workbench (it asks the control-plane, `/api/auth/check`, on every request).

![The browser reaches only the gateway. API requests go to the control-plane. For Grafana the gateway first asks whether the person is signed in; for Jupyter an ordinary member is refused.](docs/diagrams/gateway.svg)

Every other service's port is bound to `127.0.0.1`, so Postgres, Redis,
MinIO and the rest are reachable only from the server itself.

**On the server** (any Linux machine with Docker; ARM and x86 both work,
and the stack wants about 8 GB of RAM, or more for big Spark jobs):

```bash
git clone https://github.com/AZURIIEAL/openscale.git && cd openscale
scripts/install.sh          # or: scripts/install.sh --site openscale.example.com
```

The installer writes `.env` with a fresh random password for Postgres,
MinIO's root account, each service's own MinIO user, Grafana's admin and
Jupyter, then builds and starts the stack and waits for it. It never
replaces a value already in `.env`, and an install whose Postgres data
already exists keeps its old database password. `.env` also sets
`COMPOSE_FILE`, so plain `docker compose ...` commands use the deploy files.
Keep `.env` private and back it up with the data. (By hand: copy
`.env.example` to `.env`, fill in every secret, and run
`docker compose -f docker-compose.yml -f docker-compose.deploy.yml up -d --build`;
the deploy files refuse to start without them.)

**Each service has its own MinIO user** (`minio/init.sh`), limited to the
lake bucket: the control-plane and the worker can write it, the query engine,
which runs people's SQL, can only read it. Only setup and backups use the
root account. `scripts/test-lake-users.sh` checks this on a running stack.

Then open `http://<server IP>/` **straight away**: the first visitor creates
the first account, which owns the first organization and administers the
install. Invite everyone else from **Members**; each invitation is a link
you send yourself (OpenScale sends no email).

**A domain.** Two ways, set by `OPENSCALE_SITE` in `.env`:

- `OPENSCALE_SITE=:80` (the default) serves plain HTTP. Put HTTPS in
  front with Cloudflare: a proxied (orange-cloud) `A` record pointing at the
  server with SSL mode **Flexible**, or a Cloudflare Tunnel to
  `http://localhost:80`. A tunnel needs no open ports at all.
- `OPENSCALE_SITE=openscale.example.com` makes the gateway get its own
  Let's Encrypt certificate. Point the domain at the server (on Cloudflare,
  DNS only / grey cloud, or orange cloud with SSL mode **Full (strict)**)
  and open ports 80 and 443.

**Opening ports on a cloud VM.** Allow TCP 80 (and 443) both in the
provider's firewall (on Oracle Cloud, the subnet's security list) and on
the VM itself. Oracle's Ubuntu images also block them in iptables:

```bash
sudo iptables -I INPUT 6 -p tcp -m multiport --dports 80,443 -j ACCEPT
sudo netfilter-persistent save
```

**Updating:** `scripts/backup.sh`, `git pull`, then `scripts/install.sh` again.

**Reaching the internals.** Use an SSH tunnel, e.g.
`ssh -L 9101:localhost:9101 server` for the MinIO console.

## Demo mode

`OPENSCALE_DEMO=true` (in `.env`, or on the command line) turns an install
into a shared, public demo. On a **fresh database** it seeds:

- **Acme Analytics** with one person per role (owner, admin, editor,
  viewer) and three projects: CO2 emissions, Gapminder, NYC Taxi;
- **Northwind Research**, a second organization with the penguins project,
  which only some of those people belong to, so you can see that
  organizations are separate;

and runs every project's pipeline as soon as its data has been fetched,
so the dashboards and the model are there when people arrive. The sign-in
screen lists the accounts; one click signs in as each. They all share
`OPENSCALE_DEMO_PASSWORD` (default `openscale-demo`), shown on that screen.

![The demo's sign-in screen: five people to try, each with a different role](docs/screens/signin.png)

So that one visitor can't spoil it for the next, the demo turns off
password and name changes, invitations, member changes, new organizations,
deletes, clearing run history and container controls. Creating projects,
datasets, queries and pipelines stays on. To reset it, start again on an
empty database (`docker compose down -v`).

The plan (who belongs where, which samples) is
[`control-plane/internal/demo`](control-plane/internal/demo/demo.go).

## Backups

```bash
scripts/backup.sh                 # -> backups/20261215T020000Z/
scripts/restore.sh 20261215T020000Z
```

A backup holds every Postgres database (users, projects, datasets, rules,
pipelines, saved queries, run history), every lake bucket in MinIO, MLflow's
store and the notebooks, plus a `manifest.txt` saying when, from which commit
and at which schema migration it was taken. `backups/` is git-ignored: copy
each backup off the machine.

`backup.sh` runs while the stack is up; a job writing to the lake at that
moment may be caught half-written, so pick a quiet time. `restore.sh` asks
first (`--yes` skips the question), stops the services that write, replaces
the databases and makes each bucket match the backup (objects written since
are deleted), then starts everything again. A backup from an older version
restores into a newer one: the control-plane migrates it on start. Deployed
installs run both with `COMPOSE_FILE=docker-compose.yml:docker-compose.deploy.yml`.

`scripts/test-backup.sh` checks the round trip on a dev stack.

## AI assistants (MCP)

OpenScale is an MCP server at `/api/mcp` on its own address, so Claude (or
any MCP client) can explore your data. It acts as the person whose API token
it carries: it sees only their projects, with their role, and its tools only
read: `list_projects`, `project_overview`, `list_datasets`,
`describe_dataset`, `run_query` (one read-only DuckDB statement, at most 200
rows back), `list_saved_queries`, `list_pipelines` and `recent_runs`.

An assistant never changes a project itself. `propose_change` files a
**suggestion**: a saved query (with its chart), a dataset's quality rules or
a pipeline, with a title and the reasoning behind it. They wait on the
project's **Suggestions** screen until an editor applies one (it is then
saved exactly as if that editor had made it, through the same checks) or
someone dismisses it; if the project refuses a change, the reason is shown
and the suggestion stays open.

![A suggestion with the SQL it would save, a warning that it replaces an existing query, and Apply and Dismiss buttons](docs/screens/suggestions.png)

Create a token under **Account**, which also shows the setup, e.g. for
Claude Code:

```bash
claude mcp add --transport http openscale https://openscale.example.com/api/mcp \
  --header "Authorization: Bearer osk_..."
```

A project admin can keep a project out of every assistant's reach with the
switch on its **Home** screen (`aiSettings.access = "none"`). Revoking the
token cuts the assistant off.

### The in-app assistant

![You ask, and the assistant reads your data with tools that see only what your role can see. What it wants to change becomes a suggestion, which a person applies or dismisses. The AI provider sees the question and the data read for it.](docs/diagrams/assistant.svg)

Each project also has an **Assistant** screen: a chat that answers with the
project's data. It uses the same tools as above, as the signed-in person with
their role, so a viewer's assistant can read and propose but never apply. A
proposed change appears in the chat with Apply and Dismiss for whoever may use
them, and the next steps it offers are buttons that ask for them. It runs inside
the control-plane and calls the Claude API or Groq, so **questions, and the data
the tools return, leave the install**. It is off until one of them has a key.

An instance admin picks the provider and enters its key under **Settings → AI**.
The key is checked with the provider, then kept in the install's own database as
it is, not encrypted, so treat the database and its backups as secret. Only
instance admins signed in through a browser can look at it again; API tokens
can't, and each look is in the audit log. With keys for both, people can switch
in the chat.

Keys can also come from `.env` (restart the control-plane). A key saved in
Settings wins, and keys from `.env` are never shown:

```bash
OPENSCALE_ASSISTANT_API_KEY=sk-ant-...
OPENSCALE_ASSISTANT_MODEL=claude-opus-5-5   # the default
OPENSCALE_ASSISTANT_BASE_URL=               # only behind an egress proxy

OPENSCALE_GROQ_API_KEY=gsk_...
OPENSCALE_GROQ_MODEL=openai/gpt-oss-120b    # the default; it must support tool use
```

Groq's free plan allows few tokens a minute, so answers there can pause for up
to a minute, and long query results are cut to fit.

If Claude declines a request, the API retries it on another Claude model
(server-side fallbacks). The conversation is kept in the browser tab only.

## Security

![A query passes the control-plane's membership check, then runs in a query engine that is locked first. It can open this project's files. Another project's files, the network and the disk are refused.](docs/diagrams/sandbox.svg)

**Accounts.** Everyone signs in with their own account. An install holds
organizations; each person is a member of one or more with a role that
applies to every project in it:

| Role | Can |
|---|---|
| Viewer | browse projects, run read-only SQL, see dashboards |
| Editor | also add data, edit rules, queries and pipelines, run jobs |
| Admin | also archive projects, invite people, change roles, make reset links |
| Owner | also everything about the organization; admins can't touch owners |

**Licensing.** Paid seats are people with a role of editor or above;
viewers are free. Without a license an install runs the free tier (3 paid
seats). A license key is checked offline and installed on Settings or with
`OPENSCALE_LICENSE` ([docs/licensing.md](docs/licensing.md)).

**Who can get an account.** By default, only people an admin invites (or
the first-run setup). For a public trial install, `OPENSCALE_ALLOW_SIGNUP=true`
adds a **Create an account** page at `/signup`: anyone gets an account and
their own organization, or joins the organizations that invited their email.
Five attempts an hour per address; never in demo mode.

**Sign in with GitHub or Google** is optional: set an OAuth app's id and
secret in `.env` ([docs/sso.md](docs/sso.md)). It lets in only people who
already have an account, or a pending invitation, for the email the
provider verified.

![Four requests meet three checks. Someone not signed in gets 401, someone from another company gets 404, a viewer running a job gets 403, and an editor's job is queued.](docs/diagrams/access.svg)

People outside an organization can't tell its projects exist. The first
account also **administers the install**: it alone can open Jupyter (a shell
next to every project's data) and start or stop containers.

Passwords are hashed with argon2id; sessions, API tokens and invitation and
reset links are random and stored only as hashes. Sign-ins are rate
limited, cross-site writes are refused, and each organization has an audit
log (Members screen).

**Before other people use it:**

1. Install with `scripts/install.sh`. It gives every service its own random
   password; plain `docker compose up` uses the development defaults above.
2. Use HTTPS (Cloudflare or `OPENSCALE_SITE`) with
   `OPENSCALE_COOKIE_SECURE=true`. The installer sets it when you give a domain.
3. Don't publish the infrastructure ports (5432, 6379, 9000, 29092, …) to
   the internet. The deploy file keeps them on `127.0.0.1`.
4. Set `OPENSCALE_INFRA_CONTROLS=false` if someone else operates the
   containers.
5. Keep `.env` and backups private. AI provider keys are stored in the
   database as they are, not encrypted.

## Design principles

- **Domain-driven structure.** Each frontend screen is a self-contained
  domain (`domain/`, `application/`, `infrastructure/`, `ui/`). The Go
  backend separates transport (`internal/api`) from adapters
  (`internal/docker`, `internal/db`, …) from pure domain types
  (`internal/health`, `internal/jobs`).
- **Dependency inversion.** Frontend hooks depend on gateway interfaces
  they own, never on a concrete HTTP client, and each picks its gateway in
  one line.
- **One package per external system.** Only `internal/redis` imports
  go-redis, only `internal/docker` imports the Docker SDK,
  `internal/streaming` kafka-go, `internal/lake` minio-go, and
  `internal/metrics` the Prometheus client.
- **No fake data in real screens, and no fake controls on real data.** A
  screen either has a real backend behind it, or it says it doesn't.
- **`etl-exposure/` is read-only history.** Copy logic out of it when a
  platform feature needs it; never import from it.

## Further reading

- [`ideas/vision-and-roadmap.md`](ideas/vision-and-roadmap.md): product vision and phased roadmap, with current status
- [`ideas/tech-stack.md`](ideas/tech-stack.md): why each technology was picked, and where the build ended up differing
- [`ideas/brainstorm.md`](ideas/brainstorm.md): the original idea list
- [`etl-exposure/README.md`](etl-exposure/README.md): the standalone pipeline OpenScale grew out of
