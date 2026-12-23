# frontend

The OpenScale console: React 19 + TypeScript + Vite 8, styled with
Tailwind CSS v4 and OpenScale's own design system (dark evening blue by default, with a light theme). All
data comes from the [control-plane](../control-plane/README.md) API. The
frontend never talks to Postgres, Kafka, MinIO or Docker directly. The one
exception is the notebook editor, which also uses Jupyter's own API.

Stack: React 19 · React Router 7 · TanStack Query 5 (server state) ·
Zustand 5 (UI state) · Tailwind CSS 4 · lucide-react · oxlint. Charts are
hand-rolled SVG components; there's no chart library.

| | |
|---|---|
| ![Home](../docs/screens/home.png) | ![Dashboards in the light theme](../docs/screens/light.png) |
| ![Data Catalog](../docs/screens/catalog.png) | ![Members](../docs/screens/members.png) |

The [main README](../README.md#what-it-looks-like) shows the other screens.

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
| `npm test` | vitest, over the pure modules (`domain/`, `rules.ts`, the demo server) |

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
    api/            httpClient (every HTTP gateway builds on it) and liveSocket (reconnecting WebSockets)
    auth/           Session, roles and what they allow, sign-in, account and invitation screens
    code/           The CodeMirror editor and its colours
    design-system/  Panel, Button, Dialog, Tabs, Field, Notice, tables and lists, tokens.css, fonts
    layout/         AppShell, Sidebar, TopBar, SearchBar (⌘K), navigation.ts (nav entries + paths)
    license/        The license panel in Settings
    project/        Current-project hook, switcher, new-project screen, /p/:slug layout, route/API path rules
    search/         Global search: entities, ranking rules, hook
    types/          Shared status types
  demo/           The live demo's recording and its replay (see below)
  assets/fonts/   Self-hosted Onest + JetBrains Mono (variable)
```

### Domains

Each screen is a self-contained domain with the same layers:

![A screen asks a hook, the hook asks its gateway, the gateway calls the control-plane through httpClient, and the answer comes back. The domain layer beside them is plain types and rules.](../docs/diagrams/layers.svg)

```
domains/pipelines/
  domain/          Plain types + pure rules (no React, no fetch), with tests
  application/     Gateway interfaces the domain owns + TanStack Query hooks (useJobRuns, useTriggerJob, …)
  infrastructure/  The http*Gateway that implements them
  ui/              React components for the screen
```

Project screens live under `/p/{slug}`; the last group belongs to the install.

| Domain | Screen | Route |
|---|---|---|
| `home` | Home | `/p/{slug}` |
| `pipelines` | Pipelines | `…/pipelines` |
| `sql-editor` | SQL Editor | `…/sql-editor` |
| `data-catalog`, `datasets` | Data Catalog | `…/data-catalog` |
| `notebooks` | Notebooks | `…/notebooks` |
| `ml-workbench` | ML Workbench | `…/ml-workbench` |
| `streaming` | Streaming | `…/streaming` |
| `dashboards` | Dashboards, and the charts | `…/dashboards` |
| `assistant` | Assistant | `…/assistant` |
| `suggestions` | Suggestions | `…/suggestions` |
| `notifications` | The bell in the top bar | |
| `system-health` | Infrastructure | `/infrastructure` |
| `connections` | Settings | `/connections` |

Members (`/members`) and Account (`/account`) are in `shared/auth/ui`.

**The dependency rule:** UI → application hooks → gateway *interface*.
Each domain picks its implementation in exactly one place, a
`const gateway = …` line in its application layer, e.g.
[`useJobRuns.ts`](src/domains/pipelines/application/useJobRuns.ts):

```ts
const gateway = httpJobsGateway;   // the only line that knows which one is used
```

Code shared by every screen goes in `src/shared/`. A domain may reuse
another domain's public pieces when it's really showing the same data.
`data-catalog` does this: its screen is the `datasets` domain's panel.

## Adding a screen

1. Create `src/domains/<name>/` with the `domain/application/infrastructure/ui`
   layers you need.
2. Add the entry (path, label, icon, subtitle) to
   [`src/shared/layout/navigation.ts`](src/shared/layout/navigation.ts),
   which is the source of truth for path strings.
3. Add the matching route in [`src/app/router.tsx`](src/app/router.tsx) --
   under `/p/:projectSlug` for a project screen, top-level for a system one.
4. If it needs data, add the endpoint to the control-plane first, then an
   `http*Gateway` that calls it through `shared/api/httpClient`.
5. Add any new route the screen reads to `src/demo/record.mjs`, so the live
   demo can show it.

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

## Design system

[`DESIGN.md`](../DESIGN.md) describes the look and its rules. In code:

- **Tokens** live in
  [`src/shared/design-system/tokens.css`](src/shared/design-system/tokens.css):
  dark and light palettes, accent, live and status colors, type and
  radii. Reuse them instead of writing colors inline.
- **Primitives** are exported from
  [`src/shared/design-system/index.ts`](src/shared/design-system/index.ts):
  layout (`Panel`, `PanelHeader`, `Tabs`, `Dialog`), controls (`Button`,
  `RunButton`, `Toggle`, `Field`) and state (`Notice`, `Loading`, `Empty`,
  `StatusPill`, `ProgressMeter`).
  Form fields use the `os-field` class from `primitives.css`.
- **Appearance** (theme, accent, chart style, text size) is
  chosen on the Settings screen, held in
  [`src/app/theme-store.ts`](src/app/theme-store.ts), and saved to the
  control-plane (`/api/appearance-settings`).

## The live demo

![A throwaway install is recorded into JSON files and published with the real app on GitHub Pages. In the browser, requests are caught before they leave and answered from the recording.](../docs/diagrams/demo.svg)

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
python ../docs/make_diagrams.py   # several README diagrams use the recording
```

[`pages.yml`](../.github/workflows/pages.yml) publishes it when `main` changes.
