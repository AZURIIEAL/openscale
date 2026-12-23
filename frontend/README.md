# frontend

The OpenScale console: React 19 + TypeScript + Vite 8, styled with
Tailwind CSS v4 and OpenScale's own design system (dark evening blue by default, with a light theme). All
data comes from the [control-plane](../control-plane/README.md) API. The
frontend never talks to Postgres, Kafka, MinIO or Docker directly.

Stack: React 19 · React Router 7 · TanStack Query 5 (server state) ·
Zustand 5 (UI state) · Tailwind CSS 4 · lucide-react · oxlint. Charts are
hand-rolled SVG components; there's no chart library.

## Run it

It runs in Docker by default (`docker compose up -d`) at
http://localhost:5173, with `./frontend` bind-mounted for hot reload. To
run it on the host instead:

```bash
docker compose stop frontend
npm install
npm run dev        # http://localhost:5173
```

| Script | |
|---|---|
| `npm run dev` | Vite dev server with HMR |
| `npm run build` | Type-check (`tsc -b`) + production build to `dist/` |
| `npm run preview` | Serve the production build locally |
| `npm run build:demo` | The [live demo](#the-live-demo), to `dist-demo/` |
| `npm run lint` | oxlint |
| `npm test` | vitest, over the pure `domain/rules.ts` and `shared/project/rules.ts` modules |

### Environment

The `VITE_` vars are read at build/dev time and inlined into the bundle,
so they're the URLs **the browser** uses. By default every one is a path on
the page's own origin: the dev server ([`vite.config.ts`](vite.config.ts))
and the deploy gateway ([`../gateway/Caddyfile`](../gateway/Caddyfile))
proxy `/api`, `/mlflow/`, `/jupyter/`, `/grafana/` and `/prometheus/` to
their services. That's what makes the console work from another machine.

| Var | Default | Used by |
|---|---|---|
| `VITE_API_BASE_URL` | empty (same origin) | every HTTP gateway and WebSocket ([`src/shared/api/httpClient.ts`](src/shared/api/httpClient.ts)); leave empty to go through the dev server's `/api` proxy |
| `OPENSCALE_PROXY_HOSTS` | unset (`localhost`) | not inlined: where the dev proxy finds the services. `compose` (set in `docker-compose.yml`) uses the compose service names |
| `VITE_JUPYTER_BASE_URL` | `/jupyter` | the notebook editor's Jupyter REST and kernel APIs (the dev proxy and the gateway add Jupyter's token) |

`FRONTEND_ORIGIN` on the control-plane only matters if you point
`VITE_API_BASE_URL` at a different origin: same-origin requests need no
CORS, and the WebSocket origin check accepts the page's own host.

## Structure

```
src/
  app/            App root, router, shell container, theme store, accent presets
  domains/        One folder per screen (see below)
  shared/
    api/          httpClient: the fetch wrapper all HTTP gateways build on
    design-system/  Panel, Well, Led, Toggle, RunButton, StatCard, gauges, icons, tokens.css, fonts
    layout/       AppShell, Sidebar, TopBar, SearchBar (⌘K), navigation.ts (nav entries + paths)
    project/      Projects: current-project hook, switcher, new-project screen, /p/:slug layout, route/API path rules
    search/       Global search: entities, ranking rules, hook
    types/        Shared status types
  assets/fonts/   Self-hosted Onest + JetBrains Mono (variable)
```

### Domains

Each screen is a self-contained domain with the same four layers:

```
domains/pipelines/
  domain/          Plain types + pure rules (no React, no fetch)
  application/     Gateway interfaces the domain owns + TanStack Query hooks (useJobRuns, useTriggerJob, …)
  infrastructure/  Gateway implementations: http*Gateway (real) and mock*Gateway (offline)
  ui/              React components for the screen
```

| Domain | Screen | Route |
|---|---|---|
| `home` | Home | `/` |
| `pipelines` | Pipelines | `/pipelines` |
| `sql-editor` | SQL Editor | `/sql-editor` |
| `data-catalog` | Data Catalog | `/data-catalog` |
| `notebooks` | Notebooks | `/notebooks` |
| `ml-workbench` | ML Workbench | `/ml-workbench` |
| `streaming` | Streaming | `/streaming` |
| `dashboards` | Dashboards | `/dashboards` |
| `system-health` | Infrastructure | `/infrastructure` |
| `connections` | Settings | `/connections` |

**The dependency rule:** UI → application hooks → gateway *interface*.
Each domain picks its implementation in exactly one place, a
`const gateway = …` line in its application layer, e.g.
[`useJobRuns.ts`](src/domains/pipelines/application/useJobRuns.ts):

```ts
const gateway = httpJobsGateway;   // swap to mockJobsGateway to work without the control-plane
```

Code shared by every screen goes in `src/shared/`. A domain may reuse
another domain's public pieces when it's really showing the same data.
`data-catalog` does this: it reuses the SQL Editor's query engine and
results table for table previews, and the Pipelines hooks for its lineage
view. It doesn't copy that code.

## Adding a screen

1. Create `src/domains/<name>/` with the `domain/application/infrastructure/ui`
   layers you need.
2. Add the entry (path, label, icon, subtitle) to
   [`src/shared/layout/navigation.ts`](src/shared/layout/navigation.ts),
   which is the source of truth for path strings.
3. Add the matching route in [`src/app/router.tsx`](src/app/router.tsx) --
   under `/p/:projectSlug` for a project screen, top-level for a system one.

## Projects

Every project screen lives under `/p/{slug}/...`; `/` redirects to the
last-used project (persisted in localStorage) or to `/projects/new`.
`useCurrentProject()` (`src/shared/project/`) reads the slug from the route;
project-scoped gateways take it as their first argument and TanStack Query
keys carry it second (`['pipelines', slug, 'runs', page]`), so switching
projects never shows another project's cached data. The control-plane
accepts the slug wherever its routes say `{projectId}`.

Dashboards is the project's charted saved queries (`SavedQueriesDashboard`);
Streaming is `ProjectStreamingScreen`. Pipelines lists the catalog jobs whose
`requiresFeature` the project has, above them the project's saved pipelines
(`PipelinesPanel`, `PipelineEditor`).
4. If it needs data, add the endpoint to the control-plane first, then an
   `http*Gateway` that calls it through `shared/api/httpClient`.

## Design system

- **Tokens** live in
  [`src/shared/design-system/tokens.css`](src/shared/design-system/tokens.css):
  dark and light palettes, accent, live and status colors, type and
  radii. Reuse them instead of writing colors inline.
- **Primitives** are exported from
  [`src/shared/design-system/index.ts`](src/shared/design-system/index.ts):
  surfaces (`Panel`, `Well`), controls (`Button`, `RunButton`, `Toggle`,
  `SegmentedToggle`) and live state (`Led`, `StatusPill`, `ProgressMeter`).
  Form fields use the `os-field` class from `primitives.css`.
- **Appearance** (theme, accent, chart style, text size) is
  chosen on the Settings screen, held in
  [`src/app/theme-store.ts`](src/app/theme-store.ts), and saved to the
  control-plane (`/api/appearance-settings`).

## The live demo

https://azuriieal.github.io/openscale/ is this app over a recording. In that
build (`--mode demo`), `src/demo/install.ts` answers `fetch()` and WebSockets
from `src/demo/data/*.json` through `src/demo/server.ts`, so every screen is the
real one. Times are moved so the recording always looks recent, and **Run**
replays a recorded run. Other builds contain none of it.

To record again, start a demo install made for this (what it holds becomes
public), let its jobs finish, and run:

```bash
node src/demo/record.mjs http://localhost:5173
npm run build:demo
python ../docs/make_diagrams.py   # the README's first diagram uses the recording
```

[`pages.yml`](../.github/workflows/pages.yml) publishes it when `main` changes.
