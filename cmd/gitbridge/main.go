// git-bridge (Go) entry point — ports the Java GitBridgeApp bootstrap.
//
// Sub-commands:
//
//	git_bridge serve /conf/runtime.json   the HTTP service (public + internal
//	                                      listeners, git-bridge 6.4.1 split)
//	git_bridge hook                        proc-receive hook mode (Option 3a:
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
	"ollitex/go/services/gitbridge/data"
	"ollitex/go/services/gitbridge/db"
	"ollitex/go/services/gitbridge/gitproto"
	"ollitex/go/services/gitbridge/repo"
	"ollitex/go/services/gitbridge/server"
	"ollitex/go/services/gitbridge/snapshot"
	"ollitex/go/services/gitbridge/swap"
	"ollitex/go/services/gitbridge/util"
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
	fmt.Fprintln(os.Stderr, "usage: git_bridge serve <runtime.json> | git_bridge hook (env: PROJECT, HOST, OAUTH2_TOKEN?, GIT_BRIDGE_CONFIG?)")
	os.Exit(2)
}

// configureSnapshotURLs initializes both URL bases used by the snapshot and
// push paths. CandidateSnapshot JSONRepresentation relies on
// util.postbackURL; without this call it emits relative api/... URLs.
func configureSnapshotURLs(cfg *config.Config) {
	snapshot.SetAPIBaseURL(cfg.APIBaseURL)
	util.SetPostbackURL(cfg.PostbackURL)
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

	configureSnapshotURLs(cfg)
	api := &snapshot.NetSnapshotApi{}
	br := bridge.BridgeFromConfig(cfg, repoStore, dbStore, swapStore, api)

	self, err := os.Executable()
	if err != nil {
		self = "git_bridge"
	}
	// Option 3a: materialise the proc-receive hook on disk for every resolved
	// repo (bridge.ensureHook installs shim + receive.procreceiverefs +
	// denyCurrentBranch). Without it, pushes are plain ref updates and the
	// bridge write path (candidate snapshot -> Overleaf postback) is bypassed.
	br.SetProcReceiveHook(func() (string, error) {
		return "#!/bin/sh\nexec " + self + " hook\n", nil
	})
	handler := server.NewServer(cfg, br, "git", self)

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	if err := server.Run(ctx, cfg, handler); err != nil {
		fmt.Fprintf(os.Stderr, "git-bridge: %v\n", err)
		os.Exit(1)
	}
	wglog.Debug("git-bridge: shutdown complete")
}

// hookMode is the Option-3a proc-receive hook process: git invokes the
// bridge binary as the proc-receive hook of a project's bare-ish repo; the
// per-ref evaluator (gitproto.HookEvaluator → bridge.Bridge.Push) decides
// ok/ng per reference and updates the managed refs itself. Config comes from
// GIT_BRIDGE_CONFIG (image ENV sets /conf/runtime.json), else argv[2], else
// /conf/runtime.json. Env contract (git-provided): PROJECT, HOST,
// OAUTH2_TOKEN (optional), GIT_PROTOCOL (optional); cwd = the project's .git
// dir, so the working tree is its parent.
func hookMode() {
	path := os.Getenv("GIT_BRIDGE_CONFIG")
	if path == "" && len(os.Args) > 2 {
		path = os.Args[2]
	}
	if path == "" {
		path = "/conf/runtime.json"
	}
	cfg, err := config.Load(path)
	if err != nil {
		fmt.Fprintf(os.Stderr, "git-bridge hook: config: %v\n", err)
		os.Exit(1)
	}

	var maxFileSize *int64
	if cfg.RepoStore != nil {
		maxFileSize = cfg.RepoStore.MaxFileSize
	}
	repoStore := repo.NewFSGitRepoStore(cfg.RootGitDirectory, maxFileSize)
	dbStore, err := db.NewSqliteDBStore(filepath.Join(cfg.RootGitDirectory, "bridge.sqlite"), cfg.SQLiteHeapLimitBytes)
	if err != nil {
		fmt.Fprintf(os.Stderr, "git-bridge hook: sqlite db store: %v\n", err)
		os.Exit(1)
	}
	swapStore := swap.FromConfigStore(cfg.SwapStore)

	configureSnapshotURLs(cfg)
	api := &snapshot.NetSnapshotApi{}
	br := bridge.BridgeFromConfigForHook(cfg, repoStore, dbStore, swapStore, api)

	cwd, err := os.Getwd()
	if err != nil {
		fmt.Fprintf(os.Stderr, "git-bridge hook: getwd: %v\n", err)
		os.Exit(1)
	}
	oauth2Token := os.Getenv("OAUTH2_TOKEN")
	var oauth2 *data.Oauth2
	if oauth2Token != "" {
		oauth2 = &data.Oauth2{Token: oauth2Token}
	}
	eval := &gitproto.HookEvaluator{
		Project:    os.Getenv("PROJECT"),
		ProjectDir: filepath.Dir(cwd), // cwd is the project's .git dir
		Oauth2:     oauth2,
		Pusher:     br,
		Hostname:   os.Getenv("HOST"),
		Store:      repoStore,
	}
	if err := gitproto.RunProcReceive(os.Stdin, os.Stdout, os.Stderr, eval); err != nil {
		fmt.Fprintf(os.Stderr, "git-bridge hook: %v\n", err)
		os.Exit(1)
	}
}
