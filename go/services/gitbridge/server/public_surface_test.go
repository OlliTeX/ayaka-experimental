// public_surface_test.go — public-listener surface parity with the live Java
// git-bridge 6.4.1 grid (quay.io/sharelatex/git-bridge:6.4.1, live-captured
// 2026-12-24): GET / → 404 "Invalid Project ID (missing project ID)"; the
// whole /api context is credential-gated (anon 401, credentialed falls through
// to the 404 grid); /project → 404 for anonymous requests.
package server

import (
	"encoding/base64"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"ollitex/go/services/gitbridge/bridge"
	"ollitex/go/services/gitbridge/config"
	"ollitex/go/services/gitbridge/db"
	"ollitex/go/services/gitbridge/repo"
	"ollitex/go/services/gitbridge/snapshot"
	"ollitex/go/services/gitbridge/swap"
)

func newPublicHandler(t *testing.T) http.Handler {
	t.Helper()
	root := t.TempDir()
	cfg := &config.Config{
		RootGitDirectory: root,
		Oauth2Server:     "http://127.0.0.1:1",
		APIBaseURL:       "http://127.0.0.1:1/api/v0/",
	}
	fsRepo := repo.NewFSGitRepoStore(root, nil)
	dbStore, err := db.NewSqliteDBStore(filepath.Join(root, "bridge.sqlite"), 0)
	if err != nil {
		t.Fatalf("sqlite: %v", err)
	}
	br := bridge.BridgeFromConfig(cfg, fsRepo, dbStore, swap.NoopSwapStore{}, &snapshot.NetSnapshotApi{})
	t.Cleanup(func() { br.Shutdown() })
	return NewServer(cfg, br, "git", "git")
}

func TestPublicSurfaceJavaParity(t *testing.T) {
	h := newPublicHandler(t)

	cases := []struct {
		name   string
		path   string
		auth   string
		status int
	}{
		{"root-anon", "/", "", http.StatusNotFound},
		{"root-basic", "/", "Basic " + basicAuth("git", "x"), http.StatusNotFound},
		{"api-anon", "/api", "", http.StatusUnauthorized},
		{"api-slash-anon", "/api/", "", http.StatusUnauthorized},
		{"api-ping-anon", "/api/v0/ping", "", http.StatusUnauthorized},
		{"api-ping-basic", "/api/v0/ping", "Basic " + basicAuth("git", "x"), http.StatusNotFound},
		{"project-anon", "/project", "", http.StatusNotFound},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, tc.path, nil)
			if tc.auth != "" {
				req.Header.Set("Authorization", tc.auth)
			}
			w := httptest.NewRecorder()
			h.ServeHTTP(w, req)
			if w.Code != tc.status {
				t.Fatalf("GET %s → %d, want %d", tc.path, w.Code, tc.status)
			}
			if tc.name == "root-anon" {
				want := "Invalid Project ID (missing project ID)\n"
				if w.Body.String() != want {
					t.Fatalf("GET / body = %q, want %q", w.Body.String(), want)
				}
			}
		})
	}
}

func basicAuth(user, pass string) string {
	return base64.StdEncoding.EncodeToString([]byte(user + ":" + pass))
}