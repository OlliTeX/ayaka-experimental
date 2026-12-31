package bridge

import (
	"os"
	"os/exec"
	"strings"
	"testing"

	"ollitex/go/services/gitbridge/config"
	"ollitex/go/services/gitbridge/data"
	"ollitex/go/services/gitbridge/repo"
	"ollitex/go/services/gitbridge/snapshot"
	"ollitex/go/services/gitbridge/swap"
	"ollitex/go/services/gitbridge/util"
	"ollitex/go/services/gitbridge/wglog"
)

// fakePresentDocAPI satisfies snapshot.SnapshotApi with a present doc so that
// GetUpdatedRepo reaches getUpdatedRepoCritical (and thus ensureHook).
type fakePresentDocAPI struct{}

func (fakePresentDocAPI) GetDoc(*data.Oauth2, string) (*snapshot.GetDocResult, error) {
	return &snapshot.GetDocResult{}, nil
}
func (fakePresentDocAPI) GetForVersion(*data.Oauth2, string, int) (*snapshot.SnapshotData, error) {
	return &snapshot.SnapshotData{}, nil
}
func (fakePresentDocAPI) GetSavedVers(*data.Oauth2, string) ([]snapshot.SnapshotInfo, error) {
	return []snapshot.SnapshotInfo{}, nil
}
func (fakePresentDocAPI) Push(*data.Oauth2, string, []byte) (*snapshot.PushResult, error) {
	return &snapshot.PushResult{}, nil
}

// TestSetProcReceiveHookInstallsShim proves the Option-3a production wiring:
// with SetProcReceiveHook set, bridge resolution (GetUpdatedRepo) materialises
// the proc-receive hook shim on disk (shebang first line) plus the two
// receive-pack config keys (receive.procreceiverefs, receive.denyCurrentBranch).
// Without the installer the hook file must NOT appear (ensureHook no-op).
func TestSetProcReceiveHookInstallsShim(t *testing.T) {
	util.SetPostbackURL("http://overleaf.test:8000/")
	root := t.TempDir()
	fsRepo := repo.NewFSGitRepoStore(root, nil)
	snapshot.SetAPIBaseURL("http://127.0.0.1:1/api/")
	b := BridgeFromConfig(
		&config.Config{RootGitDirectory: root},
		fsRepo, newFakeDBStore(), swap.NoopSwapStore{}, fakePresentDocAPI{})
	defer b.Shutdown()

	if _, err := fsRepo.InitRepo("p1"); err != nil {
		t.Fatalf("InitRepo: %v", err)
	}
	hookPath := rootPath(root, "p1", ".git", "hooks", "proc-receive")

	// Control: no installer → no hook on disk.
	_, _ = b.GetUpdatedRepo(nil, "p1")
	if _, err := os.Stat(hookPath); err == nil {
		t.Fatalf("hook shim installed without SetProcReceiveHook")
	}

	b.SetProcReceiveHook(func() (string, error) {
		return "#!/bin/sh\nexec /usr/local/bin/git_bridge hook\n", nil
	})
	_, _ = b.GetUpdatedRepo(nil, "p1")
	body, err := os.ReadFile(hookPath)
	if err != nil {
		t.Fatalf("hook shim not installed after SetProcReceiveHook: %v", err)
	}
	if !strings.HasPrefix(string(body), "#!/bin/sh\nexec ") {
		t.Fatalf("unexpected hook body: %q", string(body))
	}
	info, err := os.Stat(hookPath)
	if err != nil {
		t.Fatalf("stat hook: %v", err)
	}
	if info.Mode().Perm()&0o111 == 0 {
		t.Fatalf("hook shim not executable: %v", info.Mode())
	}

	// The installer also sets the two receive-pack config keys.
	for key, want := range map[string]string{
		"receive.procreceiverefs":   "adm:refs/heads/",
		"receive.denyCurrentBranch": "ignore",
	} {
		out, err := exec.Command("git", "-C", rootPath(root, "p1"), "config", "--get", key).Output()
		if err != nil {
			t.Fatalf("git config --get %s: %v", key, err)
		}
		if got := strings.TrimSpace(string(out)); got != want {
			t.Fatalf("git config %s = %q, want %q", key, got, want)
		}
	}
	wglog.Debug("hook shim test complete")
}

func TestBridgeFromConfigForHookSkipsRepositoryPurge(t *testing.T) {
	root := t.TempDir()
	staleProject := rootPath(root, "stale-project")
	if err := os.MkdirAll(staleProject, 0o755); err != nil {
		t.Fatal(err)
	}
	b := BridgeFromConfigForHook(
		&config.Config{RootGitDirectory: root},
		repo.NewFSGitRepoStore(root, nil),
		newFakeDBStore(),
		swap.NoopSwapStore{},
		fakePresentDocAPI{},
	)
	defer b.Shutdown()
	if _, err := os.Stat(staleProject); err != nil {
		t.Fatalf("hook construction purged a project directory: %v", err)
	}
}

func rootPath(parts ...string) string {
	return strings.Join(parts, string(os.PathSeparator))
}
