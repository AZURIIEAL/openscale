// Command server is the OpenScale control-plane: the Go service that backs
// the frontend's control-plane API (system health, pipelines, jobs) by
// talking to Docker, Postgres, and Redis directly.
package main

import (
	"context"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/rs/zerolog"

	"github.com/AZURIIEAL/openscale/control-plane/internal/api"
	"github.com/AZURIIEAL/openscale/control-plane/internal/coderun"
	"github.com/AZURIIEAL/openscale/control-plane/internal/config"
	"github.com/AZURIIEAL/openscale/control-plane/internal/db"
	"github.com/AZURIIEAL/openscale/control-plane/internal/demo"
	"github.com/AZURIIEAL/openscale/control-plane/internal/docker"
	"github.com/AZURIIEAL/openscale/control-plane/internal/lake"
	"github.com/AZURIIEAL/openscale/control-plane/internal/metrics"
	"github.com/AZURIIEAL/openscale/control-plane/internal/mlflow"
	"github.com/AZURIIEAL/openscale/control-plane/internal/queryengine"
	"github.com/AZURIIEAL/openscale/control-plane/internal/redis"
	"github.com/AZURIIEAL/openscale/control-plane/internal/samples"
	"github.com/AZURIIEAL/openscale/control-plane/internal/sso"
	"github.com/AZURIIEAL/openscale/control-plane/internal/streaming"
	"github.com/AZURIIEAL/openscale/control-plane/internal/ws"
)

func main() {
	logger := zerolog.New(zerolog.ConsoleWriter{Out: os.Stdout, TimeFormat: time.RFC3339}).
		With().Timestamp().Logger()

	cfg, err := config.Load()
	if err != nil {
		log.Fatalf("config: %v", err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	watcher, err := docker.NewWatcher(cfg.DockerHost)
	if err != nil {
		logger.Fatal().Err(err).Msg("failed to connect to Docker daemon")
	}
	defer watcher.Close()

	pool, err := db.NewPool(ctx, cfg.PostgresDSN)
	if err != nil {
		logger.Fatal().Err(err).Msg("failed to connect to Postgres")
	}
	defer pool.Close()

	if err := db.Migrate(ctx, pool); err != nil {
		logger.Fatal().Err(err).Msg("failed to apply migrations")
	}
	database := db.New(pool)

	redisClient := redis.NewClient(cfg.RedisAddr)
	defer redisClient.Close()

	jobEvents, err := redisClient.SubscribeJobEvents(ctx)
	if err != nil {
		logger.Fatal().Err(err).Msg("failed to subscribe to job events")
	}
	hub := ws.NewHub()
	go hub.Run(jobEvents)

	wsHandler := ws.NewHandler(hub, database, cfg.FrontendOrigin, api.ProjectIDFromRequest)

	streamingClient := streaming.NewClient(cfg.KafkaBroker)

	lakeClient, err := lake.NewClient(cfg.MinioEndpoint, cfg.MinioAccessKey, cfg.MinioSecretKey)
	if err != nil {
		logger.Fatal().Err(err).Msg("failed to build MinIO client")
	}

	m := metrics.New(database)

	engine := queryengine.NewClient(cfg.QueryEngineURL)

	// Python and notebook steps run on the notebook server, driven from here.
	var code *api.CodeRunner
	if cfg.JupyterURL != "" {
		code = api.NewCodeRunner(database, redisClient, cfg.JupyterURL, cfg.JupyterToken, logger)
		if n, err := database.FailOrphanedRuns(ctx, []string{coderun.JobPython, coderun.JobNotebook}); err != nil {
			logger.Warn().Err(err).Msg("code steps: fail orphaned runs")
		} else if n > 0 {
			logger.Info().Int64("runs", n).Msg("code steps: failed runs a restart interrupted")
		}
	}
	orchestrator := api.NewOrchestrator(database, api.NewDispatcher(database, redisClient).WithCode(code), logger)
	go orchestrator.Run(ctx)

	go cleanExpiredSessions(ctx, database, logger)

	sampleList, err := samples.Load(os.DirFS(cfg.SamplesDir))
	if err != nil {
		logger.Warn().Err(err).Str("dir", cfg.SamplesDir).Msg("no sample projects")
		sampleList = nil
	}

	authCfg := api.AuthConfig{
		CookieSecure:     cfg.CookieSecure,
		SessionTTL:       cfg.SessionTTL,
		InfraControls:    cfg.InfraControls,
		AllowOrgCreation: cfg.AllowOrgCreation,
		AllowSignup:      cfg.AllowSignup,
		License:          api.LicenseConfig{Key: cfg.License},
		PublicURL:        cfg.PublicURL,
		SSO: sso.Enabled(sso.Config{
			GitHubClientID: cfg.GitHubClientID, GitHubClientSecret: cfg.GitHubClientSecret,
			GoogleClientID: cfg.GoogleClientID, GoogleClientSecret: cfg.GoogleClientSecret,
		}),
	}
	if cfg.Demo {
		plan := demo.DefaultPlan()
		seeded, err := api.SeedDemo(ctx, database, api.NewDispatcher(database, redisClient), plan, sampleList, cfg.DemoPassword)
		if err != nil {
			logger.Fatal().Err(err).Msg("failed to seed the demo")
		}
		if len(seeded) > 0 {
			logger.Info().Int("projects", len(seeded)).Msg("demo seeded; pipelines start once the sample data is fetched")
			go api.RunPipelinesWhenReady(ctx, database, orchestrator, seeded, 10*time.Second, 2*time.Hour, logger)
		}
		authCfg.Demo = &api.DemoConfig{Accounts: plan.Display(), Password: cfg.DemoPassword}
	}

	router := api.NewRouter(api.Deps{
		Watcher:        watcher,
		DB:             database,
		Redis:          redisClient,
		WS:             wsHandler,
		Streaming:      streamingClient,
		Lake:           lakeClient,
		Engine:         engine,
		MLflow:         mlflow.NewClient(cfg.MLflowURL),
		Orchestrator:   orchestrator,
		Code:           code,
		Metrics:        m,
		FrontendOrigin: cfg.FrontendOrigin,
		MaxUploadBytes: cfg.MaxUploadBytes,
		Auth:           authCfg,
		Samples:        sampleList,
		Assistant: api.AssistantConfig{
			Claude: api.ProviderConfig{APIKey: cfg.AssistantAPIKey, Model: cfg.AssistantModel, BaseURL: cfg.AssistantBaseURL},
			Groq:   api.ProviderConfig{APIKey: cfg.GroqAPIKey, Model: cfg.GroqModel, BaseURL: cfg.GroqBaseURL},
		},
	})

	srv := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           router,
		ReadHeaderTimeout: 5 * time.Second,
	}

	go func() {
		logger.Info().Str("port", cfg.Port).Str("frontendOrigin", cfg.FrontendOrigin).Msg("control-plane listening")
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			logger.Fatal().Err(err).Msg("server failed")
		}
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt, syscall.SIGTERM)
	<-stop

	logger.Info().Msg("shutting down")

	shutdownCtx, shutdownCancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer shutdownCancel()
	_ = srv.Shutdown(shutdownCtx)
	cancel() // stops the job-events subscription goroutine
}

// cleanExpiredSessions drops expired sessions hourly; SessionUser already
// ignores them, this only keeps the table small.
func cleanExpiredSessions(ctx context.Context, database *db.DB, logger zerolog.Logger) {
	t := time.NewTicker(time.Hour)
	defer t.Stop()
	for {
		if n, err := database.DeleteExpiredSessions(ctx); err != nil && ctx.Err() == nil {
			logger.Warn().Err(err).Msg("clean expired sessions")
		} else if n > 0 {
			logger.Info().Int64("sessions", n).Msg("removed expired sessions")
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}
