// Package config loads control-plane runtime settings from the environment.
package config

import (
	"fmt"
	"time"

	"github.com/caarlos0/env/v11"
)

// Config holds every setting the control-plane needs at startup. Nothing
// downstream reads os.Getenv directly -- this struct is the single source
// of truth, built once in main and passed down.
type Config struct {
	Port           string `env:"PORT" envDefault:"8080"`
	FrontendOrigin string `env:"FRONTEND_ORIGIN" envDefault:"http://localhost:5173"`

	// DockerHost overrides the Docker Engine API endpoint. Empty means
	// "let the SDK decide" (DOCKER_HOST env var, or the platform default
	// -- npipe on Windows, unix socket on Linux/macOS).
	DockerHost string `env:"DOCKER_HOST"`

	// PostgresDSN and RedisAddr default to the host-run dev loop (go run/air
	// against the compose-published ports); docker-compose overrides both
	// to container names for the control-plane service itself.
	PostgresDSN string `env:"POSTGRES_DSN" envDefault:"postgres://openscale:openscale@localhost:5432/openscale?sslmode=disable"`
	RedisAddr   string `env:"REDIS_ADDR" envDefault:"localhost:6379"`

	// KafkaBroker follows the same host-run-vs-compose default split as
	// PostgresDSN/RedisAddr above; docker-compose overrides it to
	// "kafka:9092" (the in-network PLAINTEXT listener) for both the
	// control-plane and worker services. The host-dev default targets
	// Kafka's EXTERNAL listener (29092, not the in-network 9092) -- see
	// docker-compose.yml's kafka service for why the two are separate
	// listeners rather than one.
	KafkaBroker string `env:"KAFKA_BROKER" envDefault:"localhost:29092"`

	// MinioEndpoint/AccessKey/SecretKey follow the same host-dev-vs-compose
	// default split as PostgresDSN/KafkaBroker above; docker-compose
	// overrides MinioEndpoint to "http://minio:9000" for the control-plane
	// service (the worker service already sets this same value). The
	// access/secret key defaults match worker/spark/common/storage.py's
	// hardcoded dev-only credentials -- same bucket, same server, no compose
	// override needed since the hardcoded defaults already agree everywhere.
	MinioEndpoint  string `env:"MINIO_ENDPOINT" envDefault:"http://localhost:9000"`
	MinioAccessKey string `env:"MINIO_ACCESS_KEY" envDefault:"minioadmin"`
	MinioSecretKey string `env:"MINIO_SECRET_KEY" envDefault:"minioadmin"`

	// QueryEngineURL is the DuckDB query service (query-engine/). It has no
	// host port in compose; the host-dev default is the port uvicorn uses
	// when run directly.
	QueryEngineURL string `env:"QUERY_ENGINE_URL" envDefault:"http://localhost:8090"`

	// MLflowURL is the MLflow tracking server the ML Workbench reads runs
	// from. Like the query engine, only the control-plane calls it.
	MLflowURL string `env:"MLFLOW_URL" envDefault:"http://localhost:5000"`

	// JupyterURL is the notebook server's base URL (with its base path,
	// e.g. http://jupyter:8888/jupyter) and JupyterToken its token. Python
	// and notebook pipeline steps run there; empty turns them off.
	JupyterURL   string `env:"JUPYTER_URL"`
	JupyterToken string `env:"JUPYTER_TOKEN"`

	// MaxUploadBytes caps one dataset file upload. Uploads stream straight
	// to MinIO, so this bounds lake usage, not memory.
	MaxUploadBytes int64 `env:"MAX_UPLOAD_BYTES" envDefault:"2147483648"`

	// CookieSecure marks the session cookie Secure. Turn it on whenever the
	// install is served over HTTPS.
	CookieSecure bool `env:"OPENSCALE_COOKIE_SECURE" envDefault:"false"`
	// SessionTTL is how long a browser stays signed in.
	SessionTTL time.Duration `env:"OPENSCALE_SESSION_TTL" envDefault:"336h"`
	// InfraControls lets instance admins start/stop/restart containers from
	// the Infrastructure screen. Hosted installs set it to false.
	InfraControls bool `env:"OPENSCALE_INFRA_CONTROLS" envDefault:"true"`
	// AllowOrgCreation lets any signed-in user create organizations; when
	// false only instance admins can.
	AllowOrgCreation bool `env:"OPENSCALE_ALLOW_ORG_CREATION" envDefault:"false"`
	// AllowSignup lets people create their own account and organization from
	// the sign-in screen (and through GitHub/Google). Off: invitation only.
	AllowSignup bool `env:"OPENSCALE_ALLOW_SIGNUP" envDefault:"false"`
	// License is a license key (from OpenScale) used until an instance admin
	// installs one from Settings. Empty: the free tier (3 paid seats).
	License string `env:"OPENSCALE_LICENSE"`
	// PublicURL is the install's address as browsers reach it
	// (https://data.example.com), for sign-in providers' callbacks. Empty:
	// the address each request came in on.
	PublicURL string `env:"OPENSCALE_PUBLIC_URL"`
	// Sign in with GitHub / Google: each is on when its OAuth app's id and
	// secret are both set. The app's callback is
	// {PublicURL}/api/auth/sso/{github|google}/callback.
	GitHubClientID     string `env:"OPENSCALE_GITHUB_CLIENT_ID"`
	GitHubClientSecret string `env:"OPENSCALE_GITHUB_CLIENT_SECRET"`
	GoogleClientID     string `env:"OPENSCALE_GOOGLE_CLIENT_ID"`
	GoogleClientSecret string `env:"OPENSCALE_GOOGLE_CLIENT_SECRET"`

	// SamplesDir holds the sample projects (the repository's samples/,
	// mounted into the container). Missing means no samples are offered.
	SamplesDir string `env:"OPENSCALE_SAMPLES_DIR" envDefault:"../samples"`
	// Demo seeds a fresh install with demo organizations, accounts and
	// sample projects (internal/demo), shows the accounts on the sign-in
	// screen and turns off what would let one visitor spoil it for others.
	Demo bool `env:"OPENSCALE_DEMO" envDefault:"false"`
	// DemoPassword is every demo account's password; it is shown publicly.
	DemoPassword string `env:"OPENSCALE_DEMO_PASSWORD" envDefault:"openscale-demo"`

	// AssistantAPIKey turns on the in-app assistant with the Claude API, and
	// GroqAPIKey with Groq. Off when both are empty: the assistant sends
	// questions and query results to the provider.
	AssistantAPIKey string `env:"OPENSCALE_ASSISTANT_API_KEY"`
	AssistantModel  string `env:"OPENSCALE_ASSISTANT_MODEL" envDefault:"claude-opus-5-5"`
	// AssistantBaseURL overrides the Claude API address (an egress proxy). Empty: the default.
	AssistantBaseURL string `env:"OPENSCALE_ASSISTANT_BASE_URL"`
	GroqAPIKey       string `env:"OPENSCALE_GROQ_API_KEY"`
	GroqModel        string `env:"OPENSCALE_GROQ_MODEL" envDefault:"openai/gpt-oss-120b"`
	GroqBaseURL      string `env:"OPENSCALE_GROQ_BASE_URL"`
}

// Load reads Config from the process environment, applying defaults for
// anything unset.
func Load() (Config, error) {
	var cfg Config
	if err := env.Parse(&cfg); err != nil {
		return Config{}, fmt.Errorf("config: parse env: %w", err)
	}
	return cfg, nil
}
