// listener_test.go — the git-bridge 6.4.1 two-listener contract:
// public listener serves the full dispatch handler, internal listener serves
// only open /metrics + /diags and 404s everything else.
package server

import (
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"ollitex/go/services/gitbridge/config"
)

func freePort(t *testing.T) int {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("free port: %v", err)
	}
	port := l.Addr().(*net.TCPAddr).Port
	_ = l.Close()
	return port
}

func TestInternalHandlerSurface(t *testing.T) {
	srv := httptest.NewServer(InternalHandlerForTest())
	defer srv.Close()

	resp, err := http.Get(srv.URL + "/metrics")
	if err != nil {
		t.Fatalf("GET /metrics: %v", err)
	}
	body, _ := io.ReadAll(resp.Body)
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Errorf("internal /metrics status = %d, want 200", resp.StatusCode)
	}
	if ct := resp.Header.Get("Content-Type"); !strings.HasPrefix(ct, "text/plain") {
		t.Errorf("internal /metrics content-type = %q, want text/plain", ct)
	}
	if !strings.Contains(string(body), "go_") && !strings.Contains(string(body), "process_") {
		t.Errorf("internal /metrics body does not look like prometheus text: %q", truncate(string(body), 80))
	}

	for _, path := range []string{"/", "/api/v0/ping", "/git-upload-pack", "/nope"} {
		resp, err := http.Get(srv.URL + path)
		if err != nil {
			t.Fatalf("GET %s: %v", path, err)
		}
		_ = resp.Body.Close()
		if resp.StatusCode != http.StatusNotFound {
			t.Errorf("internal %s status = %d, want 404", path, resp.StatusCode)
		}
	}
}

func TestRunBindsPublicAndInternal(t *testing.T) {
	publicPort, internalPort := freePort(t), freePort(t)
	dir := t.TempDir()
	cfgPath := filepath.Join(dir, "runtime.json")
	doc := `{"port": ` + itoa(publicPort) + `, "internalPort": ` + itoa(internalPort) +
		`, "bindIp": "127.0.0.1", "idleTimeout": 1000, "rootGitDirectory": ` + q(dir) +
		`, "apiBaseUrl": "http://127.0.0.1:60000/api/v0", "postbackBaseUrl": "http://127.0.0.1:1", ` +
		`"serviceName": "Overleaf"}`
	if err := os.WriteFile(cfgPath, []byte(doc), 0o600); err != nil {
		t.Fatalf("write cfg: %v", err)
	}
	cfg, err := config.Load(cfgPath)
	if err != nil {
		t.Fatalf("Load: %v", err)
	}

	publicHandler := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusTeapot)
	})
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- Run(ctx, cfg, publicHandler) }()

	// Wait for both listeners.
	var publicResp, internalResp *http.Response
	var errPub, errInt error
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) && (publicResp == nil || internalResp == nil) {
		if publicResp == nil {
			publicResp, errPub = http.Get("http://127.0.0.1:" + itoa(publicPort) + "/anything")
			if errPub != nil {
				publicResp = nil
				time.Sleep(20 * time.Millisecond)
			}
		}
		if internalResp == nil {
			internalResp, errInt = http.Get("http://127.0.0.1:" + itoa(internalPort) + "/metrics")
			if errInt != nil {
				internalResp = nil
				time.Sleep(20 * time.Millisecond)
			}
		}
	}
	if publicResp == nil {
		t.Fatalf("public listener never came up: %v", errPub)
	}
	_ = publicResp.Body.Close()
	if publicResp.StatusCode != http.StatusTeapot {
		t.Errorf("public status = %d, want the full handler's 418", publicResp.StatusCode)
	}
	if internalResp == nil {
		t.Fatalf("internal listener never came up: %v", errInt)
	}
	_ = internalResp.Body.Close()
	if internalResp.StatusCode != http.StatusOK {
		t.Errorf("internal /metrics status = %d, want 200", internalResp.StatusCode)
	}

	cancel()
	select {
	case err := <-done:
		if err != nil {
			t.Errorf("Run returned %v", err)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("Run did not shut down after cancel")
	}
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n]
}

func itoa(n int) string { return strconv.Itoa(n) }

func q(s string) string {
	b, err := json.Marshal(s)
	if err != nil {
		panic(err)
	}
	return string(b)
}

// TestPublicObservabilityGated — 6.4.1 parity: the PUBLIC listener 401s
// anonymous /metrics and /diags; credentials pass the gate. The open scrape
// surface lives on the internal listener (TestInternalHandlerSurface).
func TestPublicObservabilityGated(t *testing.T) {
	publicPort, internalPort := freePort(t), freePort(t)
	dir := t.TempDir()
	cfgPath := filepath.Join(dir, "runtime.json")
	doc := `{"port": ` + itoa(publicPort) + `, "internalPort": ` + itoa(internalPort) +
		`, "bindIp": "127.0.0.1", "idleTimeout": 1000, "rootGitDirectory": ` + q(dir) +
		`, "apiBaseUrl": "http://127.0.0.1:60000/api/v0", "postbackBaseUrl": "http://127.0.0.1:1", ` +
		`"serviceName": "Overleaf"}`
	if err := os.WriteFile(cfgPath, []byte(doc), 0o600); err != nil {
		t.Fatalf("write cfg: %v", err)
	}
	cfg, err := config.Load(cfgPath)
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	srv := httptest.NewServer(NewServer(cfg, nil, "git", "git_bridge"))
	defer srv.Close()

	resp, err := http.Get(srv.URL + "/metrics")
	if err != nil {
		t.Fatalf("GET /metrics: %v", err)
	}
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusUnauthorized {
		t.Errorf("anonymous public /metrics = %d, want 401", resp.StatusCode)
	}
	if resp.Header.Get("WWW-Authenticate") == "" {
		t.Error("anonymous public /metrics missing WWW-Authenticate challenge")
	}
	req, _ := http.NewRequest(http.MethodGet, srv.URL+"/metrics", nil)
	req.SetBasicAuth("git", "token")
	resp, err = http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("GET /metrics with creds: %v", err)
	}
	body, _ := io.ReadAll(resp.Body)
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Errorf("credentialed public /metrics = %d, want 200", resp.StatusCode)
	}
	if len(body) == 0 {
		t.Error("credentialed public /metrics body empty")
	}
}
