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

func TestCLIBotAutomationSpace(t *testing.T) {
	const botID = "00000000-0000-4000-8000-0000000000f2"
	const otherSpaceID = "00000000-0000-4000-8000-0000000000b2"
	for _, tc := range []struct {
		name, env, flag, want string
		wantErr               bool
	}{
		{"flag_overrides_env", "OPEN", otherSpaceID, otherSpaceID, false},
		{"env_prefix", "OPEN", "", cliSpaceID, false},
		{"unset", "", "", "", false},
		{"unknown_env", "UNKNOWN", "", "", true},
		{"unknown_flag", "OPEN", "UNKNOWN", "", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			center, h := newCLICenter(t), newCLIHarness(t)
			h.login(center)
			base := "/api/v1/organizations/" + cliOrgID
			path := base + "/bots/" + botID + "/automations"
			center.json("GET "+base+"/spaces", 200, `{"spaces":[{"id":"`+cliSpaceID+`","prefix":"OPEN"}]}`)
			center.json("POST "+path, 201, `{"id":"rule"}`)
			h.env["OPENFOX_SPACE"] = tc.env
			args := []string{"automation", "create", "--bot", botID, "--title", "提醒", "--prompt", "整理进展", "--trigger-kind", "comment", "--contains", "周报"}
			if tc.flag != "" {
				args = append(args, "--space", tc.flag)
			}
			err := h.run(args...)
			posts := center.requests("POST", path)
			if tc.wantErr {
				if exitCodeOf(err) != cliExitNotFound || len(posts) != 0 {
					t.Fatalf("无法解析空间时不应创建规则，err=%v posts=%d", err, len(posts))
				}
				return
			}
			if err != nil || len(posts) != 1 {
				t.Fatalf("创建规则失败，err=%v posts=%d", err, len(posts))
			}
			var body map[string]any
			if err := json.Unmarshal([]byte(posts[0].Body), &body); err != nil {
				t.Fatal(err)
			}
			if got, present := body["space_id"]; present != (tc.want != "") || (present && got != tc.want) {
				t.Fatalf("space_id=%v present=%t, want %q", got, present, tc.want)
			}
		})
	}
}

func TestCLIBotAutomationOnce(t *testing.T) {
	const botID = "00000000-0000-4000-8000-0000000000f2"
	const chatID = "00000000-0000-4000-8000-0000000000f3"
	const deadline = "2030-01-02T10:00:00+08:00"
	for _, tc := range []struct{ argument, target, chat string }{
		{"main", "main", ""},
		{"new", "new", ""},
		{chatID, "conversation", chatID},
	} {
		t.Run(tc.target, func(t *testing.T) {
			center, h := newCLICenter(t), newCLIHarness(t)
			h.login(center)
			path := "/api/v1/organizations/" + cliOrgID + "/bots/" + botID + "/automations"
			center.json("POST "+path, 201, `{"id":"rule"}`)
			if err := h.run("automation", "create", "--bot", botID, "--title", "提醒", "--prompt", "整理进展", "--trigger-kind", "once", "--deadline", deadline, "--results-to", tc.argument); err != nil {
				t.Fatal(err)
			}
			posts := center.requests("POST", path)
			if len(posts) != 1 {
				t.Fatalf("创建请求数 %d", len(posts))
			}
			var body map[string]any
			if err := json.Unmarshal([]byte(posts[0].Body), &body); err != nil {
				t.Fatal(err)
			}
			config, ok := body["config"].(map[string]any)
			chat, present := body["conversation_id"]
			t.Logf("一次性提醒请求 %s", posts[0].Body)
			if !ok || len(config) != 0 || body["deadline"] != deadline || body["kind"] != "once" || body["result_target"] != tc.target || present != (tc.chat != "") || (present && chat != tc.chat) {
				t.Fatalf("一次性提醒请求不符合契约 %v", body)
			}
		})
	}
}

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
