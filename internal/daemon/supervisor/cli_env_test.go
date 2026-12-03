package supervisor

import (
	"os"
	"strings"
	"testing"
)

func TestPrepareRunCLITokenFileAndCleanup(t *testing.T) {
	dir := t.TempDir()
	path1, cleanup1, err := prepareRunCLITokenFile(dir, "org/space/agent/conv", "run-1", "ofx_run_token1")
	if err != nil {
		t.Fatalf("prepareRunCLITokenFile failed: %v", err)
	}
	info, err := os.Stat(path1)
	if err != nil {
		t.Fatalf("stat token file: %v", err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("expected 0600 permissions, got %o", info.Mode().Perm())
	}
	raw, err := os.ReadFile(path1)
	if err != nil || strings.TrimSpace(string(raw)) != "ofx_run_token1" {
		t.Fatalf("unexpected token file content: %q, err=%v", string(raw), err)
	}
	// 相同 scope 应复用相同路径（兼容 Codex 进程池复用）。
	path2, cleanup2, err := prepareRunCLITokenFile(dir, "org/space/agent/conv", "run-2", "ofx_run_token2")
	if err != nil {
		t.Fatalf("second prepareRunCLITokenFile failed: %v", err)
	}
	if path2 != path1 {
		t.Fatalf("expected pooled scope to reuse token file path: %q != %q", path2, path1)
	}
	raw, _ = os.ReadFile(path2)
	if strings.TrimSpace(string(raw)) != "ofx_run_token2" {
		t.Fatalf("expected updated token, got %q", string(raw))
	}
	cleanup2()
	if _, err := os.Stat(path1); !os.IsNotExist(err) {
		t.Fatalf("expected token file removed after cleanup, err=%v", err)
	}
	cleanup1()
}

func TestBuildCLISection(t *testing.T) {
	if got := buildCLISection(RunContext{}, false); got != "" {
		t.Fatalf("expected empty section when cliReady=false, got %q", got)
	}
	assistant := buildCLISection(RunContext{IsAssistant: true, SpaceID: "s1", SpaceName: "OpenFox", SpacePrefix: "OPE"}, true)
	for _, want := range []string{"openfox agent targets", "openfox iteration", "openfox automation", "OPE", "openfox-action"} {
		if !strings.Contains(assistant, want) {
			t.Fatalf("assistant CLI section missing %q:\n%s", want, assistant)
		}
	}
	normal := buildCLISection(RunContext{IsAssistant: false, SpaceID: "s1", SpaceName: "OpenFox", SpacePrefix: "OPE"}, true)
	if !strings.Contains(normal, "openfox task list") || strings.Contains(normal, "openfox agent targets") {
		t.Fatalf("unexpected normal agent CLI section:\n%s", normal)
	}
}
