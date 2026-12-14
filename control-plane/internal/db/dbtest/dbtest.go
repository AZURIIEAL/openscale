// Package dbtest gives tests outside internal/db a freshly migrated,
// throwaway Postgres database (see internal/db's own testdb_test.go, which
// does the same for tests inside the package). Tests are skipped when
// OPENSCALE_TEST_DSN is unset.
package dbtest

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"net/url"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/AZURIIEAL/openscale/control-plane/internal/db"
)

// DSNEnv names the admin connection string tests create databases with.
const DSNEnv = "OPENSCALE_TEST_DSN"

// New returns a DB on a new, migrated database that is dropped when t ends.
func New(t testing.TB) *db.DB {
	t.Helper()
	d, _ := NewWithPool(t)
	return d
}

// NewWithPool is New plus the pool, for tests that must set up rows only
// another service writes (the worker's job catalog, say).
func NewWithPool(t testing.TB) (*db.DB, *pgxpool.Pool) {
	t.Helper()
	dsn := os.Getenv(DSNEnv)
	if dsn == "" {
		t.Skipf("%s not set; skipping database test", DSNEnv)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	admin, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatalf("connect admin: %v", err)
	}
	b := make([]byte, 6)
	_, _ = rand.Read(b)
	name := "openscale_test_" + hex.EncodeToString(b)
	if _, err := admin.Exec(ctx, "CREATE DATABASE "+name); err != nil {
		admin.Close()
		t.Fatalf("create test database: %v", err)
	}
	u, err := url.Parse(dsn)
	if err != nil {
		t.Fatalf("parse %s: %v", DSNEnv, err)
	}
	u.Path = "/" + name
	pool, err := pgxpool.New(ctx, u.String())
	if err != nil {
		t.Fatalf("connect test database: %v", err)
	}
	t.Cleanup(func() {
		pool.Close()
		dropCtx, dropCancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer dropCancel()
		_, _ = admin.Exec(dropCtx, fmt.Sprintf("DROP DATABASE IF EXISTS %s WITH (FORCE)", name))
		admin.Close()
	})
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	return db.New(pool), pool
}
