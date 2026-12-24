// git-bridge (Go) entry point — ports the Java GitBridgeApp bootstrap.
//
// Sub-commands:
//
//	git_bridge serve /conf/runtime.json   the HTTP service (public + internal
//	                                      listeners, git-bridge 6.4.1 split)
//	git_bridge hook                        proc-receive hook mode (Option 3a;
//	                                      not wired yet — see SESSION2_VERIFICATION.md)
//
// The Dockerfile CMD is ["git_bridge", "serve", "/conf/runtime.json"].
package main

import (
	"context"
	"fmt"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"

	"ollitex/go/services/gitbridge/bridge"
	"ollitex/go/services/gitbridge/config"
	"ollitex/go/services/gitbridge/db"
	"ollitex/go/services/gitbridge/repo"
	"ollitex/go/services/gitbridge/server"
	"ollitex/go/services/gitbridge/snapshot"
	"ollitex/go/services/gitbridge/swap"
	"ollitex/go/services/gitbridge/wglog"
)

func main() {
	if len(os.Args) < 2 {
		usage()
	}
	switch os.Args[1] {
	case "serve":
		serve()
	case "hook":
		hookMode()
	default:
		usage()
	}
}

func usage() {
	fmt.Fprintln(os.Stderr, "usage: git_bridge serve <runtime.json> | git_bridge hook")
	os.Exit(2)
}

// serve wires the full bridge (repo store, sqlite db store, swap store,
// snapshot API) and runs the two-listener HTTP surface.
func serve() {
	path := "/conf/runtime.json"
	if len(os.Args) > 2 {
		path = os.Args[2]
	}
	cfg, err := config.Load(path)
	if err != nil {
		fmt.Fprintf(os.Stderr, "git-bridge: %v\n", err)
		os.Exit(1)
	}

	var maxFileSize *int64
	if cfg.RepoStore != nil {
		maxFileSize = cfg.RepoStore.MaxFileSize
	}
	repoStore := repo.NewFSGitRepoStore(cfg.RootGitDirectory, maxFileSize)
	dbStore, err := db.NewSqliteDBStore(filepath.Join(cfg.RootGitDirectory, "bridge.sqlite"), cfg.SQLiteHeapLimitBytes)
	if err != nil {
		fmt.Fprintf(os.Stderr, "git-bridge: sqlite db store: %v\n", err)
		os.Exit(1)
	}
	swapStore := swap.FromConfigStore(cfg.SwapStore)

	snapshot.SetAPIBaseURL(cfg.APIBaseURL)
	api := &snapshot.NetSnapshotApi{}
	br := bridge.BridgeFromConfig(cfg, repoStore, dbStore, swapStore, api)

	self, err := os.Executable()
	if err != nil {
		self = "git_bridge"
	}
	handler := server.NewServer(cfg, br, "git", self)

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	if err := server.Run(ctx, cfg, handler); err != nil {
		fmt.Fprintf(os.Stderr, "git-bridge: %v\n", err)
		os.Exit(1)
	}
	wglog.Debug("git-bridge: shutdown complete")
}

// hookMode is the Option-3a proc-receive hook process. Not wired yet: without
// the on-disk shim (Bridge.SetProcReceiveHook) a push bypasses the bridge
// write path, so serving is the only safe mode until the shim + evaluator
// wiring lands (TODO-dcc6929e).
func hookMode() {
	fmt.Fprintln(os.Stderr, "git-bridge: hook mode not wired yet (Option 3a proc-receive shim); running 'serve' instead is unsupported")
	os.Exit(1)
}
