package api

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"

	"github.com/go-chi/chi/v5"
)

// Acting as someone: the MCP tools and applying a suggestion both send an
// ordinary request through this API with the caller's own credentials, so
// the route's own checks (membership, role, demo) decide, exactly as for
// the screens. No second permission model exists to drift.

// callerCreds are the headers that say who r is.
func callerCreds(r *http.Request) http.Header {
	creds := http.Header{}
	for _, h := range []string{"Authorization", "Cookie", "Origin"} {
		if v := r.Header.Get(h); v != "" {
			creds.Set(h, v)
		}
	}
	return creds
}

// replay sends one request through api as creds and returns the answer.
func replay(ctx context.Context, api http.Handler, creds http.Header, method, path string, body []byte) *httptest.ResponseRecorder {
	// A fresh request: no routing state or identity carried over from the
	// request that caused it; the replayed credentials decide who it is.
	sub := context.WithValue(ctx, chi.RouteCtxKey, (*chi.Context)(nil))
	sub = context.WithValue(sub, identityCtxKey{}, nil)
	sub = context.WithValue(sub, roleCtxKey{}, nil)
	sub = context.WithValue(sub, projectCtxKey{}, nil)
	req, err := http.NewRequestWithContext(sub, method, path, bytes.NewReader(body))
	rec := httptest.NewRecorder()
	if err != nil {
		http.Error(rec, err.Error(), http.StatusBadRequest)
		return rec
	}
	for k, v := range creds {
		req.Header[k] = v
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	api.ServeHTTP(rec, req)
	return rec
}
