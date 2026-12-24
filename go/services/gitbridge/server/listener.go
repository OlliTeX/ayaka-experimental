// listener.go — the two-listener wiring git-bridge 6.4.1 requires.
//
// Upstream 6.4.1 splits the HTTP surface over two connectors:
//   - the public connector (`port`, 8000): everything (git smart-HTTP, /api,
//     /snapshot, /metrics) behind the auth guards;
//   - the internal connector (`internalPort`, GIT_BRIDGE_INTERNAL_PORT,
//     default 8001): ONLY the open Prometheus metrics + diagnostics surface
//     (Java: initInternalBaseHandler = PrometheusHandler + DiagnosticsHandler).
//
// The public listener serves the full dispatch handler built by NewServer; the
// internal listener serves internalHandler() below. Both bind cfg.BindIp.
package server

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"sync"
	"time"

	"ollitex/go/services/gitbridge/config"
	"ollitex/go/services/gitbridge/wglog"
)

// internalHandler serves the internal-port surface: open /metrics and /diags,
// 404 for everything else (parity with the Java internal connector).
func internalHandler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodGet && metricsRe.MatchString(r.URL.Path):
			w.Header().Set("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
			w.Write([]byte(runtimeMetrics()))
		case (r.Method == http.MethodGet || r.Method == http.MethodHead) && diagsRe.MatchString(r.URL.Path):
			w.Header().Set("Content-Type", "text/plain")
			w.Write([]byte(diagnosticsBody))
		default:
			http.NotFound(w, r)
		}
	})
}

// InternalHandlerForTest exposes internalHandler to the package tests without
// widening the public API.
func InternalHandlerForTest() http.Handler { return internalHandler() }

// Run starts the public listener (full handler) and the internal listener
// (open metrics/diags only) and blocks until ctx is cancelled, then shuts both
// down gracefully. Mirrors the Java boot log lines ("Listening on port: …",
// "Listening on internal port: …").
func Run(ctx context.Context, cfg *config.Config, handler http.Handler) error {
	publicAddr := fmt.Sprintf("%s:%d", cfg.GetBindIp(), cfg.GetPort())
	internalAddr := fmt.Sprintf("%s:%d", cfg.GetBindIp(), cfg.GetInternalPort())

	publicLis, err := net.Listen("tcp", publicAddr)
	if err != nil {
		return fmt.Errorf("public listener: %w", err)
	}
	internalLis, err := net.Listen("tcp", internalAddr)
	if err != nil {
		_ = publicLis.Close()
		return fmt.Errorf("internal listener: %w", err)
	}

	publicSrv := &http.Server{Handler: handler}
	internalSrv := &http.Server{Handler: internalHandler()}
	wglog.Info("Listening on port: %d", actualPort(publicLis))
	wglog.Info("Listening on internal port: %d", actualPort(internalLis))

	var wg sync.WaitGroup
	var publicErr, internalErr error
	wg.Add(2)
	go func() { defer wg.Done(); publicErr = serveHTTP(publicSrv, publicLis) }()
	go func() { defer wg.Done(); internalErr = serveHTTP(internalSrv, internalLis) }()

	<-ctx.Done()
	shutdownCtx, cancel := context.WithTimeout(context.Background(), idleTimeout(cfg))
	defer cancel()
	var wgShutdown sync.WaitGroup
	wgShutdown.Add(2)
	go func() { defer wgShutdown.Done(); _ = publicSrv.Shutdown(shutdownCtx) }()
	go func() { defer wgShutdown.Done(); _ = internalSrv.Shutdown(shutdownCtx) }()
	wgShutdown.Wait()
	wg.Wait()
	return errors.Join(publicErr, internalErr)
}

func serveHTTP(srv *http.Server, lis net.Listener) error {
	err := srv.Serve(lis)
	if errors.Is(err, http.ErrServerClosed) {
		return nil
	}
	return err
}

func actualPort(lis net.Listener) int {
	if tcp, ok := lis.Addr().(*net.TCPAddr); ok {
		return tcp.Port
	}
	return 0
}

func idleTimeout(cfg *config.Config) time.Duration {
	if cfg.GetIdleTimeout() > 0 {
		return time.Duration(cfg.GetIdleTimeout()) * time.Millisecond
	}
	return 30 * time.Second
}
