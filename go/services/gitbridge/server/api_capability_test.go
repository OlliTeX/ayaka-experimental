package server

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestPostbackCapabilityRoutesDoNotRequireGitOAuth(t *testing.T) {
	h := newPublicHandler(t)

	cases := []struct {
		name   string
		method string
		path   string
		body   string
		want   int
	}{
		{
			name:   "file with invalid key reaches handler",
			method: http.MethodGet,
			path:   "/api/project/file.txt?key=wrong",
			want:   http.StatusNotFound,
		},
		{
			name:   "postback with unknown project reaches key check",
			method: http.MethodPost,
			path:   "/api/project/wrong/postback",
			body:   `{"code":"upToDate","latestVerId":1}`,
			want:   http.StatusConflict,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(tc.method, tc.path, strings.NewReader(tc.body))
			w := httptest.NewRecorder()
			h.ServeHTTP(w, req)
			if w.Code != tc.want {
				t.Fatalf("%s %s → %d, want %d; body=%q", tc.method, tc.path, w.Code, tc.want, w.Body.String())
			}
			if got := w.Header().Get("WWW-Authenticate"); got != "" {
				t.Fatalf("capability route returned a Git Basic challenge: %q", got)
			}
		})
	}
}

func TestNonCapabilityApiRoutesKeepCredentialGate(t *testing.T) {
	h := newPublicHandler(t)
	for _, path := range []string{"/api/v0/ping", "/api/", "/api/project/file.txt"} {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
		if w.Code != http.StatusUnauthorized {
			t.Fatalf("GET %s → %d, want 401", path, w.Code)
		}
	}
}
