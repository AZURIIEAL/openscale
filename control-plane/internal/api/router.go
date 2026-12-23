// Package api wires HTTP routes to their handlers. Handlers stay thin --
// they translate HTTP <-> domain calls and own no business logic themselves.
package api

import (
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/go-chi/cors"

	"github.com/AZURIIEAL/openscale/control-plane/internal/auth"
	"github.com/AZURIIEAL/openscale/control-plane/internal/db"
	"github.com/AZURIIEAL/openscale/control-plane/internal/docker"
	"github.com/AZURIIEAL/openscale/control-plane/internal/lake"
	"github.com/AZURIIEAL/openscale/control-plane/internal/metrics"
	"github.com/AZURIIEAL/openscale/control-plane/internal/mlflow"
	"github.com/AZURIIEAL/openscale/control-plane/internal/queryengine"
	"github.com/AZURIIEAL/openscale/control-plane/internal/redis"
	"github.com/AZURIIEAL/openscale/control-plane/internal/samples"
	"github.com/AZURIIEAL/openscale/control-plane/internal/streaming"
	"github.com/AZURIIEAL/openscale/control-plane/internal/ws"
)

// Deps is everything the router needs. Tests fill in only DB, Metrics
// and Auth; routes that need the rest are not exercised there.
type Deps struct {
	Watcher   *docker.Watcher
	DB        *db.DB
	Redis     *redis.Client
	WS        *ws.Handler
	Streaming *streaming.Client
	Lake      *lake.Client
	Engine    *queryengine.Client
	// LakeFiles overrides Lake (tests fake it).
	LakeFiles lakeStore
	// MLflow is the tracking store the ML Workbench reads runs from.
	MLflow         *mlflow.Client
	Orchestrator   *Orchestrator
	Metrics        *metrics.Metrics
	FrontendOrigin string
	MaxUploadBytes int64
	Auth           AuthConfig
	// Samples are the shipped sample projects new projects can start from.
	Samples []samples.Sample
	// Assistant is the in-app chat; off until it or Settings has an API key.
	Assistant AssistantConfig
	// Code runs Python and notebook pipeline steps; nil without a notebook
	// server. The Orchestrator's dispatcher must use the same one.
	Code *CodeRunner
}

// NewRouter builds the full HTTP route tree for the control-plane.
//
// Every /api route except sign-in and the health probe needs a signed-in
// caller (session cookie or API token). Project routes then need
// membership in the project's organization, and each route states the
// least role it needs: read (viewer), write (editor) or admin.
func NewRouter(d Deps) http.Handler {
	r := chi.NewRouter()

	r.Use(middleware.RequestID)
	r.Use(forwardedFor)
	r.Use(d.Metrics.Middleware)
	r.Use(middleware.Recoverer)
	r.Use(cors.Handler(cors.Options{
		AllowedOrigins:   []string{d.FrontendOrigin},
		AllowedMethods:   []string{http.MethodGet, http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete},
		AllowedHeaders:   []string{"Content-Type", "Authorization"},
		AllowCredentials: true,
		MaxAge:           300,
	}))

	r.Get("/healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("ok"))
	})
	r.Handle("/metrics", d.Metrics.Handler())

	authn := authenticator{db: d.DB, allowedOrigins: []string{d.FrontendOrigin}}
	authHandler := NewAuthHandler(d.DB, d.Auth)
	orgsHandler := NewOrgsHandler(d.DB, d.Auth)
	licenseHandler := NewLicenseHandler(d.DB, d.Auth.License)
	healthHandler := NewHealthHandler(d.Watcher)
	actionHandler := NewContainerActionHandler(d.Watcher)
	statsHandler := NewStatsHandler(d.Watcher)
	jobsHandler := NewJobsHandler(d.DB, d.Redis)
	jobsHandler.codeSteps = d.Code != nil
	homeHandler := NewHomeHandler(d.DB)
	appearanceHandler := NewAppearanceHandler(d.DB)
	streamingHandler := NewStreamingHandler(d.Streaming, d.FrontendOrigin)
	dispatcher := NewDispatcher(d.DB, d.Redis).WithCode(d.Code)
	projectsHandler := NewProjectsHandler(d.DB, dispatcher)
	savedQueriesHandler := NewSavedQueriesHandler(d.DB)
	pipelinesHandler := NewPipelinesHandler(d.DB, d.Redis, d.Orchestrator, d.Code != nil)
	projectQueryHandler := NewProjectQueryHandler(d.DB, d.Engine, maxQueryRows)
	samplesHandler := NewSamplesHandler(d.Samples, projectsHandler)
	mlHandler := NewMLHandler(d.MLflow)
	files := d.LakeFiles
	if files == nil && d.Lake != nil {
		files = d.Lake
	}
	datasetsHandler := NewDatasetsHandler(d.DB, files, d.Engine, dispatcher, d.MaxUploadBytes)
	datasetFilesHandler := NewDatasetFilesHandler(d.DB, files)
	// The MCP tools call this same router as the caller, so they need it.
	var self http.Handler = r
	mcpHandler := newMCPHandler(func() http.Handler { return self })
	suggestionsHandler := NewSuggestionsHandler(d.DB, func() http.Handler { return self })
	assistantHandler := NewAssistantHandler(d.DB, d.Assistant, func() http.Handler { return self })

	write := require(auth.ActWrite)
	admin := require(auth.ActAdminProject)
	manage := require(auth.ActManageMembers)
	// Off in a shared demo: whatever would lock others out or wipe data.
	noDemo := notInDemo(d.Auth)

	r.Route("/api", func(r chi.Router) {
		r.Use(authn.Middleware)

		// Sign-in: open to anyone; each handler checks what it needs.
		r.Route("/auth", func(r chi.Router) {
			r.Get("/status", authHandler.Status)
			r.Post("/setup", authHandler.Setup)
			r.Post("/login", authHandler.Login)
			r.Post("/signup", authHandler.Signup)
			r.Post("/logout", authHandler.Logout)
			r.Get("/check", authHandler.Check)
			r.Get("/invitations/{token}", authHandler.GetInvitation)
			r.Post("/invitations/{token}/accept", authHandler.AcceptInvitation)
			r.Post("/password-resets/{token}", authHandler.CompletePasswordReset)
			r.Get("/sso", authHandler.SSOProviders)
			r.Get("/sso/{provider}", authHandler.SSOStart)
			r.Get("/sso/{provider}/callback", authHandler.SSOCallback)

			r.Group(func(r chi.Router) {
				r.Use(requireUser)
				r.With(noDemo).Patch("/me", authHandler.UpdateMe)
				r.With(noDemo).Post("/password", authHandler.ChangePassword)
				r.Get("/tokens", authHandler.ListTokens)
				r.Post("/tokens", authHandler.CreateToken)
				r.Delete("/tokens/{id}", authHandler.RevokeToken)
				// The notebook editor's kernels call the API with this.
				r.With(requireInstanceAdmin).Post("/notebook-token", authHandler.NotebookToken)
				r.Get("/identities", authHandler.Identities)
			})
		})

		r.Group(func(r chi.Router) {
			r.Use(requireUser)

			// The stack itself: anyone signed in sees its health; only
			// instance admins act on containers, and only where allowed.
			r.Get("/system-health", healthHandler.ServeHTTP)
			// The install's license: anyone sees plan and seats; instance
			// admins install a key.
			r.Get("/license", licenseHandler.Get)
			r.With(requireInstanceAdmin, noDemo).Put("/license", licenseHandler.Put)
			r.Get("/container-stats", statsHandler.ServeHTTP)
			r.Group(func(r chi.Router) {
				r.Use(requireInstanceAdmin)
				r.Use(infraControls(d.Auth.infraAllowed()))
				r.Post("/services/{id}/start", actionHandler.Start)
				r.Post("/services/{id}/stop", actionHandler.Stop)
				r.Post("/services/{id}/restart", actionHandler.Restart)
			})

			// Read-only tools for AI assistants, as the token's owner.
			r.Handle("/mcp", mcpHandler)
			r.Get("/assistant", assistantHandler.Status)
			r.Group(func(r chi.Router) {
				r.Use(requireInstanceAdmin, requireSession, noDemo)
				r.Get("/assistant/settings", assistantHandler.Settings)
				r.Put("/assistant/settings", assistantHandler.SaveSettings)
				r.Get("/assistant/keys/{provider}", assistantHandler.RevealKey)
				r.Delete("/assistant/keys/{provider}", assistantHandler.DeleteKey)
			})

			r.Get("/appearance-settings", appearanceHandler.Get)
			r.Put("/appearance-settings", appearanceHandler.Update)

			// The job catalog the worker publishes; the same for every project.
			r.Get("/jobs/catalog", jobsHandler.Catalog)

			r.Get("/orgs", orgsHandler.List)
			r.With(noDemo).Post("/orgs", orgsHandler.Create)
			r.Route("/orgs/{orgId}", func(r chi.Router) {
				r.Use(orgsHandler.Middleware)
				r.Get("/", orgsHandler.Get)
				r.Get("/members", orgsHandler.ListMembers)
				// Role rules (admins never touch owners) live in the handlers;
				// members may remove themselves.
				r.With(manage, noDemo).Patch("/members/{userId}", orgsHandler.UpdateMember)
				r.With(noDemo).Delete("/members/{userId}", orgsHandler.RemoveMember)
				r.With(manage, noDemo).Post("/members/{userId}/password-reset", orgsHandler.CreatePasswordReset)
				r.With(manage).Get("/invitations", orgsHandler.ListInvitations)
				r.With(manage, noDemo).Post("/invitations", orgsHandler.CreateInvitation)
				r.With(manage).Delete("/invitations/{id}", orgsHandler.RevokeInvitation)
				r.With(manage).Get("/audit", orgsHandler.Audit)
			})

			r.Get("/projects", projectsHandler.List)
			r.Post("/projects", projectsHandler.Create)
			r.Post("/projects/import", projectsHandler.Import)
			r.Get("/samples", samplesHandler.List)
			r.Post("/projects/from-sample", samplesHandler.CreateProject)
			r.Route("/projects/{projectId}", func(r chi.Router) {
				// Resolves {projectId} (id or slug) once, 404s unknown ones and
				// ones the caller isn't a member of, and puts the project and
				// the caller's role in the request context for every route below.
				r.Use(projectsHandler.Middleware)

				r.Get("/", projectsHandler.Get)
				r.With(admin).Patch("/", projectsHandler.Update)
				r.With(admin, noDemo).Delete("/", projectsHandler.Archive)
				r.Get("/export", projectsHandler.Export)

				r.With(write).Post("/jobs/{type}/run", jobsHandler.Run)
				r.Get("/jobs/runs", jobsHandler.ListRuns)
				r.With(write, noDemo).Delete("/jobs/runs", jobsHandler.ClearRuns)
				r.With(write).Post("/jobs/cancel-all", jobsHandler.CancelAll)
				r.With(write).Post("/jobs/{id}/control", jobsHandler.Control)
				// Live status/log events for one of the project's runs.
				r.Get("/ws/jobs/{id}", d.WS.HandleJobWS)

				r.Get("/pipelines", pipelinesHandler.List)
				r.With(write).Post("/pipelines", pipelinesHandler.Create)
				r.With(write).Put("/pipelines/{name}", pipelinesHandler.Update)
				r.With(write, noDemo).Delete("/pipelines/{name}", pipelinesHandler.Delete)
				r.With(write).Post("/pipelines/{name}/run", pipelinesHandler.Run)
				r.Get("/pipeline-runs", pipelinesHandler.ListRuns)
				r.Get("/pipeline-runs/{id}", pipelinesHandler.GetRun)
				r.With(write).Post("/pipeline-runs/{id}/cancel", pipelinesHandler.CancelRun)

				r.Get("/streaming/topics", streamingHandler.ProjectTopics)
				r.Get("/streaming/ws", streamingHandler.ProjectWS)
				r.Get("/saved-queries", savedQueriesHandler.List)
				r.With(write).Put("/saved-queries/{name}", savedQueriesHandler.Put)
				r.With(write).Delete("/saved-queries/{name}", savedQueriesHandler.Delete)

				r.Get("/home/stats", homeHandler.Stats)
				r.Get("/home/jobs", homeHandler.Jobs)

				// Proposed changes: anyone who reads may propose; applying
				// replays the change as the applier (so it needs write, and
				// the target route checks again); the proposer may withdraw.
				r.Get("/suggestions", suggestionsHandler.List)
				r.Post("/suggestions", suggestionsHandler.Create)
				r.With(write).Post("/suggestions/{id}/apply", suggestionsHandler.Apply)
				r.Post("/suggestions/{id}/dismiss", suggestionsHandler.Dismiss)

				// The in-app assistant: reads as the caller, proposes, never writes.
				r.Post("/assistant", assistantHandler.Chat)

				r.Get("/datasets", datasetsHandler.List)
				r.With(write).Post("/datasets", datasetsHandler.Create)
				r.Get("/datasets/{name}", datasetsHandler.Get)
				r.With(write, noDemo).Delete("/datasets/{name}", datasetsHandler.Delete)
				r.With(write).Post("/datasets/{name}/files", datasetsHandler.AddFile)
				r.Get("/datasets/{name}/preview", datasetsHandler.Preview)
				r.Get("/datasets/{name}/profile", datasetsHandler.Profile)
				// Whole-dataset reads (the notebook helper): the Parquet parts.
				r.Get("/datasets/{name}/files", datasetFilesHandler.List)
				r.Get("/datasets/{name}/files/{part}", datasetFilesHandler.Get)
				r.With(write).Put("/datasets/{name}/rules", datasetsHandler.UpdateRules)
				r.With(write).Put("/datasets/{name}/column-types", datasetsHandler.UpdateColumnTypes)
				// Testing rules and running SQL read data; the engine's
				// sandbox refuses writes, so viewers may do both.
				r.Post("/datasets/{name}/rules/test", datasetsHandler.TestRules)

				// The project's own SQL editor backend: DuckDB over its datasets.
				r.Post("/query", projectQueryHandler.Run)
				r.Get("/query/catalog", projectQueryHandler.Catalog)

				// The ML Workbench: the project's training runs (read-only).
				r.Get("/ml/runs", mlHandler.ListRuns)
				r.Get("/ml/runs/{runId}", mlHandler.GetRun)
			})
		})
	})

	return r
}

// infraControls answers 403 when the install turned container actions off
// (hosted installs, where the operator runs the stack).
func infraControls(enabled bool) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if !enabled {
				http.Error(w, "container controls are turned off on this install", http.StatusForbidden)
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}
