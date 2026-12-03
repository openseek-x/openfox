package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestCLIRunTokenFileAndAgentIterationAutomationCommands(t *testing.T) {
	const (
		orgID      = "11111111-1111-4111-8111-111111111111"
		spaceID    = "22222222-2222-4222-8222-222222222222"
		computerID = "33333333-3333-4333-8333-333333333333"
		grantID    = "44444444-4444-4444-8444-444444444444"
		agentID    = "55555555-5555-4555-8555-555555555555"
		iterID     = "66666666-6666-4666-8666-666666666666"
		autoID     = "77777777-7777-4777-8777-777777777777"
		runToken   = "ofx_run_0123456789abcdefghijklmnopqrstuvwxyzABCDEFG"
	)

	var gotAgentCreate map[string]any
	var gotIterCreate map[string]any
	var gotAutoCreate map[string]any

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+runToken {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/organizations/"+orgID+"/devices":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"devices": []map[string]any{{
					"id": computerID, "name": "MacBook", "status": "ACTIVE", "grant_id": grantID,
					"grant_status": "ACTIVE", "grant_scope": "ORGANIZATION", "online": true,
					"runtimes": []map[string]any{{"provider": "codex", "runnable": true}},
				}},
			})
		case r.Method == http.MethodPost && r.URL.Path == "/api/v1/organizations/"+orgID+"/spaces/"+spaceID+"/agents":
			_ = json.NewDecoder(r.Body).Decode(&gotAgentCreate)
			w.WriteHeader(http.StatusCreated)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"id": agentID, "space_id": spaceID, "name": gotAgentCreate["name"], "kind": "CODE", "visibility": "PRIVATE", "version": 1,
				"config": map[string]any{"runtime": "codex", "model": "default", "computer_id": computerID, "grant_id": grantID},
			})
		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/organizations/"+orgID+"/spaces/"+spaceID+"/agents":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"agents": []map[string]any{{"id": agentID, "name": "代码审查助手", "kind": "CODE", "visibility": "PRIVATE"}},
			})
		case r.Method == http.MethodPost && r.URL.Path == "/api/v1/organizations/"+orgID+"/spaces/"+spaceID+"/iterations":
			_ = json.NewDecoder(r.Body).Decode(&gotIterCreate)
			w.WriteHeader(http.StatusCreated)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"id": iterID, "number": 1, "name": gotIterCreate["name"], "status": "planned",
				"start_date": gotIterCreate["start_date"], "end_date": gotIterCreate["end_date"], "version": 1,
			})
		case r.Method == http.MethodPost && r.URL.Path == "/api/v1/organizations/"+orgID+"/spaces/"+spaceID+"/automations":
			_ = json.NewDecoder(r.Body).Decode(&gotAutoCreate)
			w.WriteHeader(http.StatusCreated)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"automation": map[string]any{"id": autoID, "title": gotAutoCreate["title"], "enabled": true, "version": 1},
			})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer server.Close()

	tokenFile := filepath.Join(t.TempDir(), "run.tok")
	if err := os.WriteFile(tokenFile, []byte(runToken+"\n"), 0o600); err != nil {
		t.Fatalf("write token file: %v", err)
	}
	env := map[string]string{
		"OPENFOX_SERVER":     server.URL,
		"OPENFOX_ORG":        orgID,
		"OPENFOX_SPACE":      spaceID,
		"OPENFOX_TOKEN_FILE": tokenFile,
	}
	runCmd := func(group string, args ...string) (string, error) {
		var stdout, stderr bytes.Buffer
		err := runCLI(group, args, cliDeps{
			stdin:      strings.NewReader(""),
			stdout:     &stdout,
			stderr:     &stderr,
			getenv:     func(k string) string { return env[k] },
			configDir:  func() (string, error) { return t.TempDir(), nil },
			httpClient: server.Client(),
			newKey:     func() string { return "idem-key-12345678" },
		})
		return stdout.String(), err
	}

	// 1. agent targets
	out, err := runCmd("agent", "targets", "--output", "json")
	if err != nil || !strings.Contains(out, computerID) {
		t.Fatalf("agent targets failed: err=%v out=%s", err, out)
	}

	// 2. agent create（自动从 targets 选默认在线电脑与 Runtime，并使用 OPENFOX_SPACE）
	out, err = runCmd("agent", "create", "--name", "代码审查助手", "--instructions", "审查 PR", "--output", "json")
	if err != nil || !strings.Contains(out, agentID) {
		t.Fatalf("agent create failed: err=%v out=%s", err, out)
	}
	cfg, _ := gotAgentCreate["config"].(map[string]any)
	if cfg["computer_id"] != computerID || cfg["grant_id"] != grantID || cfg["runtime"] != "codex" {
		t.Fatalf("unexpected agent create config: %+v", cfg)
	}

	// 3. iteration create
	out, err = runCmd("iteration", "create", "--name", "Sprint 1", "--start-date", "2026-12-01", "--end-date", "2026-12-14", "--output", "json")
	if err != nil || !strings.Contains(out, iterID) {
		t.Fatalf("iteration create failed: err=%v out=%s", err, out)
	}
	if gotIterCreate["name"] != "Sprint 1" {
		t.Fatalf("unexpected iteration create payload: %+v", gotIterCreate)
	}

	// 4. automation create
	out, err = runCmd("automation", "create", "--title", "每日汇总", "--agent", "代码审查助手", "--prompt", "汇总今日任务", "--trigger-kind", "schedule", "--cron", "0 9 * * 1-5", "--output", "json")
	if err != nil || !strings.Contains(out, autoID) {
		t.Fatalf("automation create failed: err=%v out=%s", err, out)
	}
	assignee, _ := gotAutoCreate["assignee"].(map[string]any)
	if assignee["id"] != agentID {
		t.Fatalf("unexpected automation assignee: %+v", assignee)
	}
	// 触发器类型与频率须为服务端接受的小写取值。
	triggers, _ := gotAutoCreate["triggers"].([]any)
	trigger, _ := triggers[0].(map[string]any)
	triggerConfig, _ := trigger["config"].(map[string]any)
	schedule, _ := triggerConfig["schedule"].(map[string]any)
	if len(triggers) != 1 || trigger["kind"] != "schedule" || schedule["frequency"] != "custom" || schedule["cron"] != "0 9 * * 1-5" {
		t.Fatalf("unexpected automation triggers: %+v", gotAutoCreate["triggers"])
	}
	// 未指定触发器时在本地给出用法错误，不发请求。
	if _, err := runCmd("automation", "create", "--title", "无触发器", "--agent", "代码审查助手", "--prompt", "x"); err == nil {
		t.Fatal("automation create without --trigger-kind should fail")
	}
}
