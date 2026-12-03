package wp19

// OPE-40 返修回归：Run 执行期 CLI 令牌在真实 PostgreSQL（FORCE RLS、应用角色）与真实 openfox 二进制下的完整链路。
// 覆盖：运行中认证 → 四类资源（迭代、任务、自动化、Agent）创建与更新 → 同 Run 有序回执 → 一张结果卡；
// 两类受限请求（CONFIRMATION_REQUIRED / RUN_TOKEN_FORBIDDEN）不改资源、不增回执；跨组织拦截；
// 同一枚原本可用的令牌在成功、失败、取消请求、租约过期后均被拒（401）。

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"openfox/internal/api"
	"openfox/internal/deviceauth"
	"openfox/internal/dispatch"
	"openfox/internal/executiondelivery"
	"openfox/internal/identity"
	"openfox/internal/platform/postgres"
	"openfox/internal/resourcepolicy"
	"openfox/internal/tenancy"
)

// ope40Fixture 是本用例独占的组织、成员、空间、电脑与 Agent：run_all 会让 wp19 包内用例共用同一个库，
// 不复用 seed() 的共享夹具，避免与派发用例的数据与容量互相影响。
type ope40Fixture struct {
	org, user, space, device, grant, agent string
}

type ope40Env struct {
	*harness
	ope40Fixture
	auth   identity.Service
	server *httptest.Server
	binary string
}

func TestOPE40RunExecutionCLIAgainstPostgreSQL(t *testing.T) {
	url := os.Getenv("OPENFOX_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("OPENFOX_TEST_DATABASE_URL is not configured")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 150*time.Second)
	defer cancel()
	pool, err := postgres.New(ctx, postgres.Config{URL: url, MaxConns: 8, ContextRole: "openfox_context", AppRole: "openfox_app",
		StatementTimeout: 3 * time.Second, LockTimeout: time.Second})
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	store, err := dispatch.NewStore(dispatch.Config{LeaseTTL: 2 * time.Minute, LeaseRenew: 5 * time.Second})
	if err != nil {
		t.Fatal(err)
	}
	hub := dispatch.NewHub()
	h := &harness{t: t, ctx: ctx, url: url, pool: pool, store: store, hub: hub, worker: &dispatch.Worker{Pool: pool, Store: store, Hub: hub}}
	f := seedOPE40(h)

	auth := identity.Service{Store: identity.PostgresStore{Pool: pool}, Now: time.Now}
	mux := http.NewServeMux()
	mux.Handle("/api/", http.StripPrefix("/api", api.New(auth, pool, false)))
	server := httptest.NewServer(mux)
	defer server.Close()
	_, thisFile, _, _ := runtime.Caller(0)
	binary := filepath.Join(t.TempDir(), "openfox")
	build := exec.CommandContext(ctx, "go", "build", "-o", binary, "./cmd/openfox")
	build.Dir = filepath.Join(filepath.Dir(thisFile), "..", "..", "..")
	if output, err := build.CombinedOutput(); err != nil {
		t.Fatalf("build openfox: %v\n%s", err, output)
	}
	e := &ope40Env{harness: h, ope40Fixture: f, auth: auth, server: server, binary: binary}

	// 1. 运行中的 Run：同一令牌完成四类资源的创建与更新。
	conversation, lease := e.startRun("")
	e.expectAuth(lease, true)
	token := e.tokenFile(lease)

	iteration := e.cliJSON(token, "iteration", "create", "--name", "ope40 iteration", "--start-date", "2026-12-10", "--end-date", "2026-12-17")
	e.cliJSON(token, "iteration", "update", iteration, "--name", "ope40 iteration renamed")
	h.expectRow(`SELECT name FROM openfox.iterations WHERE id = $1::uuid`, []any{iteration}, "ope40 iteration renamed")

	task := e.cliJSON(token, "task", "create", "--title", "ope40 task")
	e.cliJSON(token, "task", "update", task, "--space", f.space, "--title", "ope40 task renamed")
	h.expectRow(`SELECT title FROM openfox.tasks WHERE id = $1::uuid`, []any{task}, "ope40 task renamed")

	automation := e.cliJSON(token, "automation", "create", "--title", "ope40 automation", "--agent", f.agent, "--prompt", "say hello", "--trigger-kind", "schedule", "--cron", "0 9 * * 1-5")
	e.cliJSON(token, "automation", "update", automation, "--title", "ope40 automation renamed")
	h.expectRow(`SELECT title FROM openfox.automations WHERE id = $1::uuid`, []any{automation}, "ope40 automation renamed")

	// Agent：测试员在 CLI-01 首先遇到 401 的是 targets 查询，这里单独断言其可用。
	if out, err := e.cli(token, "agent", "targets", "--output", "json"); err != nil {
		t.Fatalf("agent targets: %v %s", err, out)
	}
	agent := e.cliJSON(token, "agent", "create", "--name", "ope40 agent", "--computer", f.device, "--grant", f.grant, "--runtime", "codex")
	e.cliJSON(token, "agent", "update", agent, "--name", "ope40 agent renamed")
	h.expectRow(`SELECT name FROM openfox.agents WHERE id = $1::uuid`, []any{agent}, "ope40 agent renamed")

	wantActions := "create_iteration,update_iteration,create_task,update_task,create_automation,update_automation,create_agent,update_agent"
	h.expectRow(`SELECT string_agg(action, ',' ORDER BY seq) FROM openfox.run_action_receipts WHERE run_id = $1::uuid`, []any{lease.RunID}, wantActions)
	h.expectRow(`SELECT string_agg(resource_id::text, ',' ORDER BY seq) FROM openfox.run_action_receipts WHERE run_id = $1::uuid`, []any{lease.RunID},
		strings.Join([]string{iteration, iteration, task, task, automation, automation, agent, agent}, ","))

	// 2. 受限请求：五类高风险操作需人工确认，控制面接口禁止；均不改资源、不增回执。
	orgPath := "/v1/organizations/" + f.org
	spacePath := orgPath + "/spaces/" + f.space
	for _, c := range []struct{ method, path, body, code string }{
		{http.MethodDelete, spacePath + "/tasks/" + task, "", "CONFIRMATION_REQUIRED"},
		{http.MethodPatch, spacePath + "/agents/" + agent, `{"archived":true}`, "CONFIRMATION_REQUIRED"},
		{http.MethodPost, spacePath + "/iterations/" + iteration + "/complete", `{}`, "CONFIRMATION_REQUIRED"},
		{http.MethodDelete, spacePath + "/iterations/" + iteration, "", "CONFIRMATION_REQUIRED"},
		{http.MethodDelete, spacePath + "/automations/" + automation, "", "CONFIRMATION_REQUIRED"},
		{http.MethodPatch, orgPath + "/members/" + bob, `{"role":"ADMIN"}`, "RUN_TOKEN_FORBIDDEN"},
		{http.MethodPost, "/v1/me/tokens", `{"name":"ope40"}`, "RUN_TOKEN_FORBIDDEN"},
		{http.MethodDelete, orgPath + "/devices/" + f.device, "", "RUN_TOKEN_FORBIDDEN"},
		{http.MethodDelete, spacePath, "", "RUN_TOKEN_FORBIDDEN"},
		// 跨组织：令牌只能访问本 Run 所属组织。
		{http.MethodGet, "/v1/organizations/" + orgB + "/spaces/" + spaceB + "/tasks", "", "RUN_TOKEN_FORBIDDEN"},
	} {
		status, code := e.request(lease.ExecutionToken, c.method, c.path, c.body)
		if status != http.StatusForbidden || code != c.code {
			t.Fatalf("%s %s = %d %s, want 403 %s", c.method, c.path, status, code, c.code)
		}
	}
	h.expectRow(`SELECT (SELECT deleted_at IS NULL FROM openfox.tasks WHERE id = $1::uuid)::text || ',' ||
		(SELECT archived_at IS NULL FROM openfox.agents WHERE id = $2::uuid)::text || ',' ||
		(SELECT status FROM openfox.iterations WHERE id = $3::uuid) || ',' ||
		(SELECT count(*) FROM openfox.automations WHERE id = $4::uuid)::text || ',' ||
		(SELECT role FROM openfox.organization_members WHERE organization_id = $5::uuid AND user_id = $6::uuid) || ',' ||
		(SELECT count(*) FROM openfox.personal_access_tokens WHERE user_id = $6::uuid)::text || ',' ||
		(SELECT count(*) FROM openfox.spaces WHERE id = $7::uuid AND deleted_at IS NULL)::text`,
		[]any{task, agent, iteration, automation, f.org, f.user, f.space}, "true,true,planned,1,OWNER,0,1")
	h.expectRow(`SELECT count(*)::text FROM openfox.run_action_receipts WHERE run_id = $1::uuid`, []any{lease.RunID}, "8")

	// 3. Run 成功结束：令牌失效，原对话出现一张按回执顺序的结果卡。
	e.finish(lease, "SUCCEEDED")
	e.expectRejected(lease, token, iteration)
	h.expectRow(`SELECT count(*)::text FROM openfox.messages WHERE conversation_id = $1::uuid AND kind = 'ACTION_EXECUTED'`, []any{conversation}, "1")
	h.expectRow(`SELECT string_agg(a->>'action', ',' ORDER BY ord) FROM openfox.messages m,
		jsonb_array_elements(m.payload->'actions') WITH ORDINALITY AS x(a, ord)
		WHERE m.conversation_id = $1::uuid AND m.kind = 'ACTION_EXECUTED'`, []any{conversation}, wantActions)

	// 4. 失败结束、取消请求、租约过期：先在运行中成功更新一次，再用同一令牌请求被拒，资源与回执保持不变。
	for _, ending := range []string{"FAILED", "CANCEL_REQUESTED", "LEASE_EXPIRED"} {
		_, lease := e.startRun(conversation)
		token := e.tokenFile(lease)
		e.cliJSON(token, "iteration", "update", iteration, "--name", "ope40 "+ending)
		h.expectRow(`SELECT count(*)::text FROM openfox.run_action_receipts WHERE run_id = $1::uuid`, []any{lease.RunID}, "1")
		switch ending {
		case "FAILED":
			e.finish(lease, "FAILED")
		case "CANCEL_REQUESTED":
			h.inUser(f.org, f.user, func(ctx context.Context, tx pgx.Tx) error {
				_, err := h.store.Cancel(ctx, tx, f.org, lease.RunID, h.actor(f.org, f.user), "ope40-cancel-"+lease.RunID[:8])
				return err
			})
			h.expectRow(`SELECT state FROM openfox.runs WHERE id = $1::uuid`, []any{lease.RunID}, "CANCEL_REQUESTED")
		case "LEASE_EXPIRED":
			h.exec(`UPDATE openfox.runs SET lease_expires_at = clock_timestamp() - interval '1 second' WHERE id = $1::uuid`, lease.RunID)
		}
		e.expectRejected(lease, token, iteration)
		h.expectRow(`SELECT name FROM openfox.iterations WHERE id = $1::uuid`, []any{iteration}, "ope40 "+ending)
		h.expectRow(`SELECT count(*)::text FROM openfox.run_action_receipts WHERE run_id = $1::uuid`, []any{lease.RunID}, "1")
		if ending == "CANCEL_REQUESTED" {
			e.finish(lease, "CANCELED")
		}
	}
}

// seedOPE40 以超级用户写入独占夹具（同 tests/integration/db/fixture.sql 的写法），再在组织上下文内配置 Agent。
func seedOPE40(h *harness) ope40Fixture {
	h.t.Helper()
	f := ope40Fixture{org: newID(h.t), user: newID(h.t), space: newID(h.t), device: newID(h.t), agent: newID(h.t)}
	for _, step := range []struct {
		query string
		args  []any
	}{
		{`INSERT INTO openfox.users (id, email) VALUES ($1::uuid, $2)`, []any{f.user, "ope40-" + f.user + "@example.test"}},
		{`INSERT INTO openfox.password_credentials (user_id, password_hash, status) VALUES ($1::uuid, 'fixture-unused', 'ACTIVE')`, []any{f.user}},
		{`INSERT INTO openfox.organizations (id, slug, name) VALUES ($1::uuid, $2, 'OPE-40 org')`, []any{f.org, "ope40-" + f.org[:8]}},
		{`INSERT INTO openfox.organization_members (organization_id, user_id, role) VALUES ($1::uuid, $2::uuid, 'OWNER')`, []any{f.org, f.user}},
		{`INSERT INTO openfox.spaces (organization_id, id, name, visibility) VALUES ($1::uuid, $2::uuid, 'OPE-40 space', 'PRIVATE')`, []any{f.org, f.space}},
		{`INSERT INTO openfox.space_members (organization_id, space_id, user_id, role) VALUES ($1::uuid, $2::uuid, $3::uuid, 'OWNER')`, []any{f.org, f.space, f.user}},
		{`INSERT INTO openfox.organization_capacity (organization_id, max_slots) VALUES ($1::uuid, 4)
		  ON CONFLICT (organization_id) DO UPDATE SET max_slots = 4`, []any{f.org}},
		{`INSERT INTO openfox.physical_devices (id, device_key, max_slots) VALUES ($1::uuid, $2, 2)`, []any{f.device, "ope40-" + f.device}},
		{`INSERT INTO openfox.device_grants (organization_id, device_id) VALUES ($1::uuid, $2::uuid)`, []any{f.org, f.device}},
		{`INSERT INTO openfox.agents (organization_id, id, device_id) VALUES ($1::uuid, $2::uuid, $3::uuid)`, []any{f.org, f.agent, f.device}},
		{`UPDATE openfox.spaces SET iterations_enabled = true, iteration_mode = 'manual' WHERE id = $1::uuid`, []any{f.space}},
		// 夹具空间不经过 000007 的默认任务配置初始化，按同样规则补齐，用于建任务。
		{`INSERT INTO openfox.task_statuses (organization_id, name, description, category, position)
		  SELECT $1::uuid, s.name, '', s.category, s.position
		    FROM (VALUES ('Backlog', 'BACKLOG', 1), ('Todo', 'TODO', 2), ('In Progress', 'IN_PROGRESS', 3),
		                 ('Done', 'DONE', 4), ('Cancelled', 'CANCELLED', 5)) AS s(name, category, position)
		   WHERE NOT EXISTS (SELECT 1 FROM openfox.task_statuses e WHERE e.organization_id = $1::uuid AND e.category = s.category)`, []any{f.org}},
		{`INSERT INTO openfox.task_types (organization_id, space_id, name, is_default) VALUES ($1::uuid, $2::uuid, 'Task', true)`, []any{f.org, f.space}},
		{`INSERT INTO openfox.workflow_statuses (organization_id, space_id, task_type_id, status_id, position, is_default)
		  SELECT tt.organization_id, tt.space_id, tt.id, ts.id, ts.position, ts.category = 'TODO'
		    FROM openfox.task_types tt JOIN openfox.task_statuses ts ON ts.organization_id = tt.organization_id
		   WHERE tt.organization_id = $1::uuid AND tt.space_id = $2::uuid`, []any{f.org, f.space}},
	} {
		h.exec(step.query, step.args...)
	}
	f.grant = h.queryText(`SELECT id::text FROM openfox.device_grants WHERE organization_id = $1::uuid AND device_id = $2::uuid`, f.org, f.device)
	conn, err := pgx.Connect(h.ctx, h.url)
	if err != nil {
		h.t.Fatal(err)
	}
	defer conn.Close(h.ctx)
	tx, err := conn.Begin(h.ctx)
	if err != nil {
		h.t.Fatal(err)
	}
	defer tx.Rollback(h.ctx)
	// Agent 配置触发器以 migrator 身份运行并受 FORCE RLS 约束，需先安装组织上下文（同 seed()）。
	for _, step := range []struct {
		query string
		args  []any
	}{
		{`SELECT openfox_private.set_tenant_context($1::uuid, $2::uuid, 1, 'user_request')`, []any{f.org, f.user}},
		{`UPDATE openfox.agents SET space_id = $3::uuid, owner_user_id = $4::uuid, name = 'OPE-40 agent',
		         kind = 'CODE', visibility = 'SHARED', status = 'ACTIVE', archived_at = NULL, current_config_version = 1
		   WHERE organization_id = $1::uuid AND id = $2::uuid`, []any{f.org, f.agent, f.space, f.user}},
		{`INSERT INTO openfox.agent_config_versions (organization_id, agent_id, config_version, computer_id, grant_id,
		         runtime, model, max_concurrency, queue_timeout_seconds, run_timeout_seconds, created_by)
		  VALUES ($1::uuid, $2::uuid, 1, $3::uuid, $4::uuid, 'codex', 'default', 2, 3600, 600, $5::uuid)`,
			[]any{f.org, f.agent, f.device, f.grant, f.user}},
	} {
		if _, err := tx.Exec(h.ctx, step.query, step.args...); err != nil {
			h.t.Fatal(err)
		}
	}
	if err := tx.Commit(h.ctx); err != nil {
		h.t.Fatal(err)
	}
	return f
}

// startRun 在（新建或已有）对话里 @Agent，经真实派发与设备 claim/Start 得到持有执行令牌的 RUNNING Run。
func (e *ope40Env) startRun(conversation string) (string, dispatch.Lease) {
	h := e.harness
	if conversation == "" {
		conversation = h.postMention(e.org, e.user, e.space, e.agent, "ope40 run cli")
	} else {
		h.postMentionIn(e.org, e.user, conversation, e.agent, "ope40 run cli again")
	}
	h.exec(`UPDATE openfox.physical_devices SET last_seen_at = clock_timestamp() WHERE id = $1::uuid`, e.device)
	result, err := h.worker.RunOnce(h.ctx)
	if err != nil {
		h.t.Fatal(err)
	}
	// 共用库里可能有其他用例的派发，只取本组织的 offer。
	var offer *dispatch.Offer
	for i := range result.Offers {
		if result.Offers[i].OrganizationID == e.org {
			if offer != nil {
				h.t.Fatal("more than one offer for the OPE-40 organization")
			}
			offer = &result.Offers[i]
		}
	}
	if offer == nil {
		h.t.Fatal("no offer for the OPE-40 organization")
	}
	var lease dispatch.Lease
	e.inDevice40(func(ctx context.Context, tx pgx.Tx) (err error) {
		claimed, err := h.store.Claim(ctx, tx, e.org, e.device, offer.OfferID)
		if err != nil {
			return err
		}
		lease = claimed
		return nil
	})
	e.inDevice40(func(ctx context.Context, tx pgx.Tx) (err error) {
		lease, err = h.store.Start(ctx, tx, e.org, e.device, lease.RunID, lease.Generation)
		return err
	})
	if lease.ExecutionToken == "" {
		h.t.Fatal("Start returned no execution token")
	}
	h.expectRow(`SELECT state FROM openfox.runs WHERE id = $1::uuid`, []any{lease.RunID}, "RUNNING")
	return conversation, lease
}

func (e *ope40Env) inDevice40(fn func(context.Context, pgx.Tx) error) {
	e.t.Helper()
	selection := tenancy.OrganizationSelection{OrganizationID: e.org, ActorID: e.device, AuthorizationVersion: 1}
	if err := e.pool.RunForOrganization(e.ctx, e.org, tenancy.SourceDeviceRequest, selector(selection), fn); err != nil {
		e.t.Fatal(err)
	}
}

func (e *ope40Env) finish(lease dispatch.Lease, status string) {
	e.inDevice40(func(ctx context.Context, tx pgx.Tx) error {
		_, err := (executiondelivery.Service{Resources: resourcepolicy.Store{}}).AppendResult(ctx, tx, e.org,
			deviceauth.Principal{DeviceID: e.device}, lease.RunID, executiondelivery.ResultInput{
				ID: newID(e.t), Generation: lease.Generation, Status: status, Summary: "ope40 " + status, Output: "ope40 " + status})
		return err
	})
}

func (e *ope40Env) expectAuth(lease dispatch.Lease, live bool) {
	e.t.Helper()
	principal, err := e.auth.AuthenticateRunExecutionToken(e.ctx, lease.ExecutionToken)
	if !live {
		if !errors.Is(err, identity.ErrSessionNotFound) {
			e.t.Fatalf("expected run token rejection, got %v", err)
		}
		return
	}
	if err != nil || principal.RunScope == nil {
		e.t.Fatalf("running Run token authentication failed: %v", err)
	}
	scope := *principal.RunScope
	if principal.UserID != e.user || scope.RunID != lease.RunID || scope.OrganizationID != e.org || scope.SpaceID != e.space || scope.AgentID != e.agent {
		e.t.Fatalf("run scope = %+v user %s", scope, principal.UserID)
	}
}

// expectRejected 断言同一令牌在 Run 结束后认证失败，且 CLI 常规写入返回 401（退出码 4）。
func (e *ope40Env) expectRejected(lease dispatch.Lease, token, iteration string) {
	e.t.Helper()
	e.expectAuth(lease, false)
	out, err := e.cli(token, "iteration", "update", iteration, "--name", "ope40 must not apply", "--output", "json")
	var exit *exec.ExitError
	if !errors.As(err, &exit) || exit.ExitCode() != 4 || !strings.Contains(string(out), "UNAUTHENTICATED") {
		e.t.Fatalf("CLI after run end: err=%v out=%s", err, out)
	}
}

func (e *ope40Env) tokenFile(lease dispatch.Lease) string {
	path := filepath.Join(e.t.TempDir(), "run-token")
	if err := os.WriteFile(path, []byte(lease.ExecutionToken), 0o600); err != nil {
		e.t.Fatal(err)
	}
	return path
}

func (e *ope40Env) cli(tokenFile string, args ...string) ([]byte, error) {
	cmd := exec.CommandContext(e.ctx, e.binary, args...)
	home := filepath.Dir(tokenFile)
	cmd.Env = []string{"HOME=" + home, "XDG_CONFIG_HOME=" + home, "PATH=" + os.Getenv("PATH"),
		"OPENFOX_SERVER=" + e.server.URL, "OPENFOX_ORG=" + e.org, "OPENFOX_SPACE=" + e.space, "OPENFOX_TOKEN_FILE=" + tokenFile}
	return cmd.CombinedOutput()
}

// cliJSON 运行一条写命令并返回响应里的资源 ID。
func (e *ope40Env) cliJSON(tokenFile string, args ...string) string {
	e.t.Helper()
	out, err := e.cli(tokenFile, append(args, "--output", "json")...)
	if err != nil {
		e.t.Fatalf("openfox %s: %v\n%s", strings.Join(args, " "), err, out)
	}
	// 自动化创建的响应把资源包在 automation 字段里，其余资源直接返回。
	var item struct {
		ID         string `json:"id"`
		Automation struct {
			ID string `json:"id"`
		} `json:"automation"`
	}
	if err := json.Unmarshal(out, &item); err != nil {
		e.t.Fatalf("openfox %s: invalid json %s", strings.Join(args, " "), out)
	}
	if item.ID == "" {
		item.ID = item.Automation.ID
	}
	if item.ID == "" {
		e.t.Fatalf("openfox %s: no id in %s", strings.Join(args, " "), out)
	}
	return item.ID
}

func (e *ope40Env) request(token, method, path, body string) (int, string) {
	e.t.Helper()
	var reader io.Reader
	if body != "" {
		reader = bytes.NewBufferString(body)
	}
	req, err := http.NewRequestWithContext(e.ctx, method, e.server.URL+"/api"+path, reader)
	if err != nil {
		e.t.Fatal(err)
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		e.t.Fatal(err)
	}
	defer resp.Body.Close()
	var payload struct {
		Error struct {
			Code string `json:"code"`
		} `json:"error"`
	}
	_ = json.NewDecoder(io.LimitReader(resp.Body, 1<<16)).Decode(&payload)
	return resp.StatusCode, payload.Error.Code
}
