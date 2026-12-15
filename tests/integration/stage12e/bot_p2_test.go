package stage12e

import (
	"encoding/json"
	"openfox/internal/bots"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestOrganizationBotP2Paths(t *testing.T) {
	env := newQcEnv(t)
	member, admin := env.member(), env.admin()
	device := env.registerDevice(env.owner(), env.org)
	env.mustHeartbeat(device, map[string]any{"runtimes": map[string]any{"codex": map[string]any{"runnable": true, "approval_modes": []string{"READ_ONLY"}}}})
	space, _ := env.seedAgent(env.owner(), env.org, qcOwnerID, device.ID)
	env.exec("UPDATE openfox.device_grants SET allow_workflows=true WHERE organization_id=$1 AND device_id=$2", env.org, device.ID)
	var tmpl struct {
		Templates []struct {
			Name        string
			Recommended map[string]any `json:"recommended_automation"`
		}
	}
	admin.must(200, "GET", "bots/templates", nil, &tmpl)
	if len(tmpl.Templates) != 3 {
		t.Fatal(tmpl)
	}
	// 定时规则不接受一次性截止时间，错误的推荐规则要连同新建的 Bot 一起回滚。
	recommended := tmpl.Templates[2].Recommended
	create := map[string]any{"name": "编辑后的日报", "recommended_automation": recommended}
	recommended["deadline"] = time.Now().Add(time.Hour)
	admin.expectError(400, "INVALID_REQUEST", "POST", "bots", create)
	delete(recommended, "deadline")
	var bot, task struct{ ID string }
	admin.must(201, "POST", "bots", create, &bot)
	base := "bots/" + bot.ID
	recommended["deadline"] = time.Now().Add(time.Hour)
	member.expectError(400, "INVALID_REQUEST", "POST", base+"/automations", recommended)
	delete(recommended, "deadline")
	recommended["config"] = map[string]any{}
	member.expectError(400, "INVALID_REQUEST", "POST", base+"/automations", recommended)
	if n := env.count("SELECT count(*) FROM openfox.automations WHERE organization_id=$1 AND assignee_id=$2 AND NOT enabled", env.org, bot.ID); n != 1 {
		t.Fatal("disabled recommendation", n)
	}
	env.owner().must(201, "POST", "spaces/"+space+"/tasks", map[string]string{"title": "空间内部原文标记"}, &task)
	action := base + "/tasks/" + task.ID + "/summon"
	body := map[string]string{"space_id": space, "body": "记住组织偏好：日期格式=YYYY-MM-DD"}
	member.expectError(403, "BOT_FORBIDDEN", "POST", action, body)
	admin.must(204, "PUT", base+"/space-grants/"+space, map[string]string{"permission": "write"}, nil)
	var chat bots.Chat
	member.must(201, "POST", action, body, &chat)
	if chat.TaskID != task.ID {
		t.Fatalf("summon association %+v", chat)
	}
	worker := env.worker()
	env.pass(worker, env.org)
	if n := env.count("SELECT count(*) FROM openfox.runs WHERE organization_id=$1 AND bot_entry='summon' AND conversation_id=$2 AND actor_id=$3", env.org, chat.ID, qcMemberID); n != 1 {
		t.Fatal("summon run", n)
	}
	admin.must(204, "DELETE", base+"/space-grants/"+space, nil, nil)
	member.expectError(403, "BOT_FORBIDDEN", "GET", base+"/chats/"+chat.ID+"/messages", nil)
	var main bots.Chat
	member.must(201, "POST", base+"/chats", map[string]any{"main": true}, &main)
	messages := base + "/chats/" + main.ID + "/messages"
	for _, s := range []string{"记住组织偏好：回复风格=简洁", "记住组织偏好：回复语言=空间内部原文标记"} {
		member.must(201, "POST", messages, bots.SendInput{Body: s, ClientID: qcNewID(t)}, nil)
	}
	var memory bots.Memory
	admin.must(200, "GET", base+"/memory", nil, &memory)
	if len(memory) != 1 || memory["回复风格"] != "简洁" {
		t.Fatal("organization memory", memory)
	}
	member.expectError(403, "BOT_FORBIDDEN", "DELETE", base+"/memory", nil)
	admin.must(204, "PUT", base+"/memory", map[string]string{"回复语言": "英文"}, nil)
	admin.must(204, "DELETE", base+"/memory", nil, nil)
	memory = nil
	admin.must(200, "GET", base+"/memory", nil, &memory)
	if len(memory) != 0 {
		t.Fatal(memory)
	}
}

func TestOrganizationBotAutomationDelivery(t *testing.T) {
	env := newQcEnv(t)
	member := env.member()
	admin := env.admin()
	device := env.registerDevice(env.owner(), env.org)
	env.mustHeartbeat(device, map[string]any{"runtimes": map[string]any{"codex": map[string]any{"runnable": true, "approval_modes": []string{"READ_ONLY"}}}})
	space, _ := env.seedAgent(env.owner(), env.org, qcOwnerID, device.ID)
	env.exec("UPDATE openfox.device_grants SET allow_workflows=true WHERE organization_id=$1 AND device_id=$2", env.org, device.ID)
	var bot struct{ ID string }
	admin.must(201, "POST", "bots", map[string]any{"name": "定时助手"}, &bot)
	base := "bots/" + bot.ID
	var destination bots.Chat
	member.must(201, "POST", base+"/chats", map[string]string{"title": "指定会话"}, &destination)
	worker := env.worker()
	invoke := newBotCLI(t, env)
	for _, target := range []string{"main", "new", "conversation"} {
		to := target
		if target == "conversation" {
			to = destination.ID
		}
		res := invoke(true, "", "automation", "create", "--bot", bot.ID, "--title", "提醒", "--prompt", "记住组织偏好：回复语言=英文",
			"--trigger-kind", "once", "--deadline", time.Now().Add(time.Hour).Format(time.RFC3339), "--results-to", to)
		autoID, _ := res["id"].(string)
		if autoID == "" {
			t.Fatal("一次性提醒缺少规则 ID")
		}
		env.exec("UPDATE openfox.automation_triggers SET next_run_at=clock_timestamp()-interval '1 second' WHERE automation_id=$1", autoID)
		for i := 0; i < 2; i++ {
			if err := worker.RunAutomations(env.ctx); err != nil {
				t.Fatal(err)
			}
		}
		var state, chat string
		env.scalar(&state, "SELECT status FROM openfox.automation_runs WHERE automation_id=$1", autoID)
		t.Logf("CLI 一次性提醒 %s 运行状态 %s", target, state)
		if state != "started" || env.count("SELECT count(*) FROM openfox.automation_runs WHERE automation_id=$1", autoID) != 1 {
			t.Fatalf("目标 %s 运行状态 %s 或触发次数异常", target, state)
		}
		env.scalar(&chat, "SELECT conversation_id::text FROM openfox.automation_runs WHERE automation_id=$1", autoID)
		if target == "conversation" && chat != destination.ID {
			t.Fatalf("wrong recipient: %s", chat)
		}
		if target == "main" && env.count("SELECT count(*) FROM openfox.conversations WHERE id=$1 AND bot_main AND owner_user_id=$2", chat, qcMemberID) != 1 {
			t.Fatal("wrong main chat")
		}
		offers := env.pass(worker, env.org)
		var run string
		env.scalar(&run, "SELECT id::text FROM openfox.runs WHERE conversation_id=$1 AND bot_entry='automation' AND actor_id=$2", chat, qcMemberID)
		deviceBase := "/v1/device/organizations/" + env.org
		claim := env.anonymous("POST", deviceBase+"/offers/"+offers[run]+"/claim", device.session, nil)
		if claim.Status != 200 {
			t.Fatalf("claim: %s", claim.Body)
		}
		start := env.anonymous("POST", deviceBase+"/runs/"+run+"/start", device.session, map[string]any{"generation": 1})
		if start.Status != 200 {
			t.Fatalf("start: %s", start.Body)
		}
		result := env.anonymous("POST", deviceBase+"/runs/"+run+"/result", device.session, map[string]any{"id": qcNewID(t), "generation": 1, "status": "SUCCEEDED", "output": "提醒已送达"})
		if result.Status != 200 {
			t.Fatalf("result: %s", result.Body)
		}
		if env.count("SELECT count(*) FROM openfox.messages WHERE conversation_id=$1 AND author_kind='BOT' AND body='提醒已送达'", chat) != 1 {
			t.Fatal("delivery missing", target)
		}
		t.Logf("目标 %s 运行 %s 会话 %s 重扫后送达一次", target, run, chat)
	}
	var memory bots.Memory
	admin.must(200, "GET", base+"/memory", nil, &memory)
	if len(memory) != 0 {
		t.Fatalf("自动化指令更改了组织偏好: %v", memory)
	}
	admin.must(204, "PUT", base+"/space-grants/"+space, map[string]string{"permission": "read"}, nil)
	var auto, task struct{ ID string }
	member.must(201, "POST", base+"/automations", map[string]any{"kind": "comment", "result_target": "new", "title": "评论提醒", "prompt": "整理进展", "enabled": true, "config": map[string]string{"contains": "周报"}}, &auto)
	env.owner().must(201, "POST", "spaces/"+space+"/tasks", map[string]string{"title": "事件任务"}, &task)
	env.owner().must(201, "POST", "spaces/"+space+"/tasks/"+task.ID+"/comments", map[string]string{"body": "周报", "client_comment_id": qcNewID(t)}, nil)
	for i := 0; i < 2; i++ {
		if err := worker.RunAutomations(env.ctx); err != nil {
			t.Fatal(err)
		}
	}
	// 重放同一条已处理事件，不能创建第二条输入或第二个投递目标。
	env.exec("UPDATE openfox.automation_events SET processed_at=NULL WHERE organization_id=$1 AND task_id=$2 AND kind='comment'", env.org, task.ID)
	if err := worker.RunAutomations(env.ctx); err != nil {
		t.Fatal(err)
	}
	if env.count("SELECT count(*) FROM openfox.messages WHERE organization_id=$1 AND body='整理进展'", env.org) != 1 {
		t.Fatal("重复生成投递输入")
	}
	if env.count("SELECT count(*) FROM openfox.automation_runs WHERE automation_id=$1 AND status='started'", auto.ID) != 1 {
		t.Fatal("comment run missing or duplicated")
	}
	// 状态、定时和创建者失去 Bot 授权时的触发，均走同一个 worker。
	var status string
	env.scalar(&status, "INSERT INTO openfox.task_statuses(organization_id,name,description,category,position) VALUES($1,'Doing P2','','IN_PROGRESS',77) RETURNING id::text", env.org)
	env.exec("INSERT INTO openfox.workflow_statuses (organization_id,space_id,task_type_id,status_id,position) SELECT organization_id,space_id,type_id,$2,77 FROM openfox.tasks WHERE id=$1", task.ID, status)
	var change, schedule struct{ ID string }
	member.must(201, "POST", base+"/automations", map[string]any{"kind": "task_status", "space_id": space, "result_target": "main", "title": "状态", "prompt": "查看进度", "enabled": true, "config": map[string]any{"status_ids": []string{status}}}, &change)
	member.must(201, "POST", base+"/automations", map[string]any{"kind": "schedule", "space_id": space, "result_target": "main", "title": "定时", "prompt": "查看进度", "enabled": true, "config": map[string]any{"schedule": map[string]string{"frequency": "daily", "time": "09:00", "timezone": "UTC"}}}, &schedule)
	var existing struct{ Version int }
	taskPath := "spaces/" + space + "/tasks/" + task.ID
	env.owner().must(200, "GET", taskPath, nil, &existing)
	env.owner().must(200, "PATCH", taskPath, map[string]any{"status_id": status, "version": existing.Version}, nil)
	env.exec("UPDATE openfox.automation_triggers SET next_run_at=clock_timestamp()-interval '1 second' WHERE automation_id=$1", schedule.ID)
	if err := worker.RunAutomations(env.ctx); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{change.ID, schedule.ID} {
		if env.count("SELECT count(*) FROM openfox.automation_runs WHERE automation_id=$1 AND status='started'", id) != 1 {
			t.Fatal("missing run", id)
		}
	}
	admin.must(204, "DELETE", base+"/space-grants/"+space, nil, nil)
	env.exec("UPDATE openfox.automation_triggers SET next_run_at=clock_timestamp()-interval '1 second' WHERE automation_id=$1", schedule.ID)
	if err := worker.RunAutomations(env.ctx); err != nil {
		t.Fatal(err)
	}
	// 无空间限制的规则不能通过运行历史暴露失权空间中关键词的命中。
	env.owner().must(201, "POST", taskPath+"/comments", map[string]string{"body": "周报", "client_comment_id": qcNewID(t)}, nil)
	if err := worker.RunAutomations(env.ctx); err != nil {
		t.Fatal(err)
	}
	if env.count("SELECT count(*) FROM openfox.automation_runs WHERE automation_id=$1", auto.ID) != 1 {
		t.Fatal("失权后仍匹配了关键词")
	}
	if env.count("SELECT count(*) FROM openfox.automation_runs WHERE automation_id=$1 AND status='failed' AND message_id IS NULL", schedule.ID) != 1 {
		t.Fatal("revoked grant should prevent delivery")
	}

}

func newBotCLI(t *testing.T, env *qcEnv) func(bool, string, ...string) map[string]any {
	t.Helper()
	tool := filepath.Join(t.TempDir(), "openfox")
	build := exec.CommandContext(env.ctx, "go", "build", "-o", tool, "../../../cmd/openfox")
	if out, err := build.CombinedOutput(); err != nil {
		t.Fatalf("build CLI: %v %s", err, out)
	}
	var token struct{ Secret string }
	env.member().must(201, "POST", "/v1/me/tokens", map[string]any{"name": "Bot CLI test", "expires_in_days": 30}, &token)
	return func(want bool, defaultSpace string, args ...string) map[string]any {
		t.Helper()
		cmd := exec.CommandContext(env.ctx, tool, append(args, "--output", "json")...)
		cmd.Env = []string{"OPENFOX_SERVER=" + env.server.URL, "OPENFOX_TOKEN=" + token.Secret, "OPENFOX_ORG=" + env.org, "XDG_CONFIG_HOME=" + t.TempDir(), "HOME=" + t.TempDir()}
		if defaultSpace != "" {
			cmd.Env = append(cmd.Env, "OPENFOX_SPACE="+defaultSpace)
		}
		out, err := cmd.CombinedOutput()
		if (err == nil) != want {
			t.Fatalf("CLI %s: %v %s", args[0], err, out)
		}
		var data map[string]any
		if want && json.Unmarshal(out, &data) != nil {
			t.Fatalf("CLI response: %s", out)
		}
		return data
	}
}

func TestOrganizationBotCLI(t *testing.T) {
	env := newQcEnv(t)
	admin := env.admin()
	invoke := newBotCLI(t, env)
	device := env.registerDevice(env.owner(), env.org)
	space, _ := env.seedAgent(env.owner(), env.org, qcOwnerID, device.ID)
	var bot, task struct{ ID string }
	admin.must(201, "POST", "bots", map[string]string{"name": "CLI 助手"}, &bot)
	env.owner().must(201, "POST", "spaces/"+space+"/tasks", map[string]string{"title": "CLI 召唤"}, &task)
	args := []string{"task", "summon", task.ID, "--space", space, "--agent", "bot:" + bot.ID}
	invoke(false, "", args...)
	admin.must(204, "PUT", "bots/"+bot.ID+"/space-grants/"+space, map[string]string{"permission": "read"}, nil)
	if invoke(true, "", args...)["task_id"] != task.ID {
		t.Fatal("CLI returned wrong task")
	}
	if invoke(true, "", "automation", "create", "--bot", bot.ID, "--title", "定时", "--prompt", "问候", "--trigger-kind", "schedule", "--cron", "0 9 * * *", "--timezone", "UTC")["id"] == nil {
		t.Fatal("CLI did not return automation")
	}
}

func TestOrganizationBotCLIAutomationSpace(t *testing.T) {
	env := newQcEnv(t)
	owner, admin := env.owner(), env.admin()
	invoke := newBotCLI(t, env)
	var bot struct{ ID string }
	admin.must(201, "POST", "bots", map[string]string{"name": "评论提醒助手"}, &bot)
	// 创建者与 Bot 均可读两个空间，排除权限过滤对触发次数的影响。
	createSpace := func(prefix string) string {
		var space struct{ ID string }
		owner.must(201, "POST", "spaces", map[string]string{"name": "空间 " + prefix, "prefix": prefix, "visibility": "shared"}, &space)
		admin.must(204, "PUT", "bots/"+bot.ID+"/space-grants/"+space.ID, map[string]string{"permission": "read"}, nil)
		return space.ID
	}
	a, b := createSpace("ALPHA"), createSpace("BRAVO")
	rules := []struct {
		title, env, flag, scope, id string
		fromA, fromB                int
	}{
		{title: "显式指定 A 覆盖环境 B", env: b, flag: "ALPHA", scope: a, fromA: 1},
		{title: "默认空间 A", env: a, scope: a, fromA: 1},
		{title: "不限空间", fromA: 1, fromB: 1},
	}
	for i, rule := range rules {
		args := []string{"automation", "create", "--bot", bot.ID, "--title", rule.title, "--prompt", rule.title, "--trigger-kind", "comment", "--contains", "周报", "--results-to", "new"}
		if rule.flag != "" {
			args = append(args, "--space", rule.flag)
		}
		id, _ := invoke(true, rule.env, args...)["id"].(string)
		if id == "" {
			t.Fatalf("%s 缺少规则 ID", rule.title)
		}
		rules[i].id = id
	}
	for _, space := range []string{a, b} {
		var task struct{ ID string }
		path := "spaces/" + space + "/tasks"
		owner.must(201, "POST", path, map[string]string{"title": "汇总进展"}, &task)
		owner.must(201, "POST", path+"/"+task.ID+"/comments", map[string]string{"body": "周报", "client_comment_id": qcNewID(t)}, nil)
	}
	worker := env.worker()
	for range 2 {
		if err := worker.RunAutomations(env.ctx); err != nil {
			t.Fatal(err)
		}
	}
	for _, rule := range rules {
		id := rule.id
		var scope string
		env.scalar(&scope, "SELECT coalesce(bot_space_id::text,'') FROM openfox.automations WHERE id=$1", id)
		total := env.count("SELECT count(*) FROM openfox.automation_runs WHERE automation_id=$1", id)
		inputs := func(space string) int {
			return env.count(`SELECT count(*) FROM openfox.automation_runs r
				JOIN openfox.conversation_inputs i ON i.organization_id=r.organization_id AND i.message_id=r.message_id
				WHERE r.automation_id=$1 AND r.status='started' AND r.trigger_payload->>'source_space_id'=$2`, id, space)
		}
		fromA, fromB := inputs(a), inputs(b)
		t.Logf("%s 运行=%d 输入 A=%d B=%d", rule.title, total, fromA, fromB)
		if scope != rule.scope || total != rule.fromA+rule.fromB || fromA != rule.fromA || fromB != rule.fromB {
			t.Errorf("%s 空间=%q 运行=%d 输入 A=%d B=%d，期望空间=%q A=%d B=%d", rule.title, scope, total, fromA, fromB, rule.scope, rule.fromA, rule.fromB)
		}
	}
}

// 用设备协议读取真正派发的指令，排除模型凭语言习惯碰巧答对的情况。
func TestOrganizationBotPreferenceContext(t *testing.T) {
	env := newQcEnv(t)
	admin, member := env.admin(), env.member()
	device := env.registerDevice(env.owner(), env.org)
	env.mustHeartbeat(device, map[string]any{"runtimes": map[string]any{"codex": map[string]any{"runnable": true, "approval_modes": []string{"READ_ONLY"}}}})
	var bot, other struct{ ID string }
	admin.must(201, "POST", "bots", map[string]string{"name": "偏好测试", "instructions": "协助成员"}, &bot)
	admin.must(201, "POST", "bots", map[string]string{"name": "另一助手"}, &other)
	path := "bots/" + bot.ID
	worker := env.worker()
	deviceBase := "/v1/device/organizations/" + env.org
	execute := func(actor *qcClient, botID, body, want string) {
		t.Helper()
		var chat bots.Chat
		chats := "bots/" + botID + "/chats"
		actor.must(201, "POST", chats, map[string]string{"title": "独立对话"}, &chat)
		actor.must(201, "POST", chats+"/"+chat.ID+"/messages", bots.SendInput{Body: body, ClientID: qcNewID(t)}, nil)
		offers := env.pass(worker, env.org)
		var run string
		env.scalar(&run, "SELECT id::text FROM openfox.runs WHERE conversation_id=$1", chat.ID)
		claim := env.anonymous("POST", deviceBase+"/offers/"+offers[run]+"/claim", device.session, nil)
		if claim.Status != 200 {
			t.Fatalf("claim %d %s", claim.Status, claim.Body)
		}
		route := deviceBase + "/runs/" + run
		rc := env.anonymous("GET", route+"/context?generation=1", device.session, nil)
		if rc.Status != 200 {
			t.Fatalf("context %d %s", rc.Status, rc.Body)
		}
		var payload struct {
			Instructions, Prompt string
			History              []any
		}
		rc.decode(t, &payload)
		if payload.Instructions != want || len(payload.History) != 0 || strings.Contains(payload.Prompt, "内部原文") {
			t.Fatalf("错误的上下文 %+v", payload)
		}
		t.Logf("bot=%s run=%s instructions=%q", botID, run, payload.Instructions)
		start := env.anonymous("POST", route+"/start", device.session, map[string]any{"generation": 1})
		if start.Status != 200 {
			t.Fatalf("start: %s", start.Body)
		}
		result := env.anonymous("POST", route+"/result", device.session, map[string]any{"generation": 1, "id": qcNewID(t), "status": "SUCCEEDED", "output": "内部原文"})
		if result.Status != 200 {
			t.Fatalf("result: %s", result.Body)
		}
	}
	execute(member, bot.ID, "请记住组织偏好：回复语言为英文。", "协助成员")
	execute(member, bot.ID, "记住组织偏好：日期格式=内部原文", "协助成员")
	execute(admin, bot.ID, "介绍一下春天", "协助成员\n组织偏好：请用英文回答。")
	execute(member, other.ID, "介绍一下春天", "")
	member.expectError(403, "BOT_FORBIDDEN", "GET", path+"/memory", nil)
	member.expectError(403, "BOT_FORBIDDEN", "PUT", path+"/memory", bots.Memory{"回复风格": "详细"})
	admin.expectError(400, "INVALID_REQUEST", "PUT", path+"/memory", bots.Memory{"回复语言": "内部原文"})
	env.outsider().expectError(404, "NOT_FOUND", "GET", in(env.otherOrg, path+"/memory"), nil)
	admin.must(204, "PUT", path+"/memory", bots.Memory{"回复语言": "中文", "回复风格": "简洁"}, nil)
	execute(member, bot.ID, "介绍一下春天", "协助成员\n组织偏好：请用中文回答，回复风格请保持简洁。")
	admin.must(204, "DELETE", path+"/memory", nil, nil)
	execute(member, bot.ID, "介绍一下春天", "协助成员")
}

func TestOrganizationBotSharedAutomationAudience(t *testing.T) {
	env := newQcEnv(t)
	owner, admin := env.owner(), env.admin()
	device := env.registerDevice(owner, env.org)
	space, agent := env.seedAgent(owner, env.org, qcOwnerID, device.ID)
	var private, bot, shared struct{ ID string }
	owner.must(201, "POST", "spaces", map[string]string{"name": "私有" + qcSuffix(t), "visibility": "private", "prefix": qcPrefix(t)}, &private)
	owner.must(201, "POST", "conversations", map[string]string{"space_id": space, "agent_id": agent, "visibility": "SHARED"}, &shared)
	memberPath := "conversations/" + shared.ID + "/members/" + qcMemberID
	owner.must(204, "PUT", memberPath, map[string]string{"access_level": "VIEWER"}, nil)
	admin.must(201, "POST", "bots", map[string]string{"name": "共享检查"}, &bot)
	path := "bots/" + bot.ID
	admin.must(204, "PUT", path+"/space-grants/"+private.ID, map[string]string{"permission": "read"}, nil)
	worker := env.worker()
	for _, allowed := range []bool{false, true} {
		if allowed {
			owner.must(204, "DELETE", memberPath, nil, nil)
		}
		var rule struct{ ID string }
		owner.must(201, "POST", path+"/automations", map[string]any{"title": "指定空间会话", "prompt": "私有任务编号 QA-123", "space_id": private.ID, "result_target": "conversation", "conversation_id": shared.ID, "kind": "once", "deadline": time.Now().Add(time.Hour), "enabled": true}, &rule)
		env.exec("UPDATE openfox.automation_triggers SET next_run_at=clock_timestamp()-interval '1 second' WHERE automation_id=$1", rule.ID)
		if err := worker.RunAutomations(env.ctx); err != nil {
			t.Fatal(err)
		}
		var status string
		env.scalar(&status, "SELECT status FROM openfox.automation_runs WHERE automation_id=$1", rule.ID)
		n := env.count("SELECT count(*) FROM openfox.messages WHERE conversation_id=$1 AND body='私有任务编号 QA-123'", shared.ID)
		if (allowed && (status != "started" || n != 1)) || (!allowed && (status != "failed" || n != 0)) {
			t.Fatalf("allowed=%t status=%s messages=%d", allowed, status, n)
		}
		if allowed {
			// 设备没有工作流授权，输入已终止且没有生成设备运行，历史不能永远显示排队。
			env.exec("UPDATE openfox.device_grants SET allow_workflows=false WHERE device_id=$1", device.ID)
			env.pass(worker, env.org)
			var history struct{ Runs []struct{ Status string } }
			owner.must(200, "GET", path+"/automations/"+rule.ID+"/runs", nil, &history)
			if len(history.Runs) != 1 || history.Runs[0].Status != "failed" {
				t.Fatalf("设备拒绝后的历史 %+v", history)
			}
		}
	}
}

func TestOrganizationBotSummonAudit(t *testing.T) {
	env := newQcEnv(t)
	owner, admin, member := env.owner(), env.admin(), env.member()
	device := env.registerDevice(owner, env.org)
	space, _ := env.seedAgent(owner, env.org, qcOwnerID, device.ID)
	var bot, task struct{ ID string }
	admin.must(201, "POST", "bots", map[string]string{"name": "召唤审计"}, &bot)
	owner.must(201, "POST", "spaces/"+space+"/tasks", map[string]string{"title": "召唤测试"}, &task)
	base := "bots/" + bot.ID
	grant := base + "/space-grants/" + space
	path := base + "/tasks/" + task.ID + "/summon"
	input := map[string]string{"space_id": space, "body": "请查看任务"}
	member.expectError(403, "BOT_FORBIDDEN", "POST", path, input)
	admin.must(204, "PUT", grant, map[string]string{"permission": "read"}, nil)
	admin.must(204, "PUT", base+"/members", bots.MemberSelection{AskPolicy: "members", MemberIDs: []string{qcOwnerID}}, nil)
	member.expectError(403, "BOT_FORBIDDEN", "POST", path, input)
	admin.must(204, "PUT", base+"/members", bots.MemberSelection{AskPolicy: "all"}, nil)
	admin.must(204, "PATCH", base, map[string]string{"status": "disabled"}, nil)
	member.expectError(409, "BOT_DISABLED", "POST", path, input)
	admin.must(204, "PATCH", base, map[string]string{"status": "active"}, nil)
	admin.must(204, "PUT", "bots/settings", map[string]bool{"enabled": false}, nil)
	member.expectError(409, "BOT_DISABLED", "POST", path, input)
	admin.must(204, "PUT", "bots/settings", map[string]bool{"enabled": true}, nil)
	member.must(201, "POST", path, input, nil)
	admin.must(204, "DELETE", grant, nil, nil)
	member.expectError(403, "BOT_FORBIDDEN", "POST", path, input)
	if n := env.count("SELECT count(*) FROM openfox.conversations WHERE bot_id=$1 AND bot_task_id=$2", bot.ID, task.ID); n != 1 {
		t.Fatalf("只应创建一次会话，实际 %d", n)
	}
	const query = `SELECT count(*) FROM openfox.audit_events WHERE organization_id=$1 AND actor_id=$2
        AND resource_kind='bot' AND resource_id=$3 AND safe_metadata->>'source'=$4 AND action=$5 AND decision=$6 AND reason=$7`
	for _, tc := range []struct {
		action, decision, reason string
		count                    int
	}{
		{"bot.summon_denied", "deny", "action_forbidden", 3},
		{"bot.summon_denied", "deny", "bot_disabled", 2},
		{"bot.summon_denied", "allow", "allowed", 0},
		{"bot.summoned", "allow", "allowed", 1},
	} {
		n := env.count(query, env.org, qcMemberID, bot.ID, task.ID, tc.action, tc.decision, tc.reason)
		t.Logf("%s %s/%s=%d", tc.action, tc.decision, tc.reason, n)
		if n != tc.count {
			t.Errorf("%s %s/%s 期望 %d，实际 %d", tc.action, tc.decision, tc.reason, tc.count, n)
		}
	}
}

func TestOrganizationBotAutomationRevocation(t *testing.T) {
	// 同一类失权分别覆盖匹配前、排队中和运行中。每个场景使用独立组织、规则和对话。
	for _, tc := range []struct{ name, stage, revoke, reason string }{
		{"D04-01", "before", "bot_use", "创建者无权使用该 Bot"},
		{"D04-02", "queued", "bot_use", ""},
		{"D04-03", "running", "bot_use", ""},
		{"D04-04", "before", "bot_space", "Bot 无权访问来源空间"},
		{"D04-05", "queued", "bot_space", ""},
		{"D04-06", "running", "bot_space", ""},
		{"D04-07", "before", "recipient", "共享对话中有收件人无权访问来源空间"},
		{"D04-08", "queued", "recipient", ""},
		{"D04-09", "running", "recipient", ""},
		{"D04-10", "running", "new_recipient", ""},
		{"D04-11", "before", "creator_space", "创建者无法访问该空间"},
		{"D04-12", "queued", "creator_space", ""},
		{"D04-13", "running", "creator_space", ""},
		{"disabled", "before", "disabled", "Bot 已停用或组织已关闭 Bot 功能"},
		{"no_space", "running", "bot_use", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			env := newQcEnv(t)
			owner, admin := env.owner(), env.admin()
			device := env.registerDevice(owner, env.org)
			space, agent := env.seedAgent(owner, env.org, qcOwnerID, device.ID)
			env.exec("UPDATE openfox.device_grants SET allow_workflows=true WHERE organization_id=$1 AND device_id=$2", env.org, device.ID)
			var source, bot, chat, rule struct{ ID string }
			owner.must(201, "POST", "conversations", map[string]string{"space_id": space, "agent_id": agent, "visibility": "SHARED"}, &chat)
			admin.must(201, "POST", "bots", map[string]string{"name": "共享回投"}, &bot)
			base := "bots/" + bot.ID
			data := map[string]any{
				"title": "权限复核", "prompt": "汇总进展", "result_target": "conversation", "conversation_id": chat.ID,
				"kind": "once", "deadline": time.Now().Add(time.Hour), "enabled": true, "config": map[string]any{},
			}
			// 来源空间与投递会话所属空间不同，拒投事件必须正确关联来源。
			if tc.name != "no_space" {
				owner.must(201, "POST", "spaces", map[string]string{"name": "来源" + qcSuffix(t), "visibility": "private", "prefix": qcPrefix(t)}, &source)
				admin.must(204, "PUT", base+"/space-grants/"+source.ID, map[string]string{"permission": "read"}, nil)
				owner.must(200, "PUT", "spaces/"+source.ID+"/members/"+qcMemberID, map[string]string{"role": "MEMBER", "status": "ACTIVE"}, nil)
				data["space_id"] = source.ID
			}
			owner.must(204, "PUT", "conversations/"+chat.ID+"/members/"+qcMemberID, map[string]string{"access_level": "VIEWER"}, nil)
			owner.must(201, "POST", base+"/automations", data, &rule)
			revoke := func() {
				t.Helper()
				switch tc.revoke {
				case "bot_use":
					admin.must(204, "PUT", base+"/members", bots.MemberSelection{AskPolicy: "members", MemberIDs: []string{qcMemberID}}, nil)
				case "bot_space":
					admin.must(204, "DELETE", base+"/space-grants/"+source.ID, nil, nil)
				case "recipient":
					owner.must(204, "DELETE", "spaces/"+source.ID+"/members/"+qcMemberID, nil, nil)
				case "new_recipient":
					owner.must(204, "PUT", "conversations/"+chat.ID+"/members/"+qcAdminID, map[string]string{"access_level": "VIEWER"}, nil)
				case "creator_space":
					env.exec("UPDATE openfox.space_members SET status='REVOKED' WHERE space_id=$1 AND user_id=$2", source.ID, qcOwnerID)
				case "disabled":
					admin.must(204, "PATCH", base, map[string]string{"status": "disabled"}, nil)
				default:
					t.Fatal(tc.revoke)
				}
			}
			if tc.stage == "before" {
				revoke()
			}
			worker := env.worker()
			env.exec("UPDATE openfox.automation_triggers SET next_run_at=clock_timestamp()-interval '1 second' WHERE automation_id=$1", rule.ID)
			for range 2 {
				if err := worker.RunAutomations(env.ctx); err != nil {
					t.Fatal(err)
				}
			}
			if tc.stage == "before" {
				var history struct {
					Runs []struct{ Status, Reason string }
				}
				owner.must(200, "GET", base+"/automations/"+rule.ID+"/runs", nil, &history)
				if len(history.Runs) != 1 || history.Runs[0].Status != "failed" || history.Runs[0].Reason != tc.reason {
					t.Fatalf("失权后的运行历史 %+v，期望 %s", history, tc.reason)
				}
				if env.count("SELECT count(*) FROM openfox.messages WHERE conversation_id=$1 AND body='汇总进展'", chat.ID) != 0 {
					t.Fatal("失权后仍发送了指令")
				}
				t.Logf("匹配前拒绝 %s，新增指令 0", history.Runs[0].Reason)
				return
			}
			// 暂时让设备离线，使运行停在已排队且未获派发的阶段。
			if tc.stage == "queued" {
				env.exec("UPDATE openfox.physical_devices SET last_seen_at=clock_timestamp()-interval '1 day' WHERE id=$1", device.ID)
			} else {
				env.mustHeartbeat(device, map[string]any{"runtimes": map[string]any{"codex": map[string]any{"runnable": true, "approval_modes": []string{"READ_ONLY"}}}})
			}
			offers := env.pass(worker, env.org)
			var run string
			env.scalar(&run, `SELECT i.run_id::text FROM openfox.automation_runs a JOIN openfox.conversation_inputs i
				ON i.organization_id=a.organization_id AND i.message_id=a.message_id WHERE a.automation_id=$1 AND i.target_bot_id=$2`, rule.ID, bot.ID)
			if tc.stage == "queued" {
				if offers[run] != "" || env.count("SELECT count(*) FROM openfox.runs WHERE id=$1 AND state='QUEUED'", run) != 1 {
					t.Fatal("未停在排队阶段")
				}
				revoke()
				env.pass(worker, env.org)
				if env.count("SELECT count(*) FROM openfox.runs WHERE id=$1 AND started_at IS NULL AND failure_code='AUTHORIZATION_REVOKED'", run) != 1 {
					t.Fatal("失权后未停止排队运行")
				}
				if env.count("SELECT count(*) FROM openfox.messages WHERE conversation_id=$1 AND author_kind='BOT'", chat.ID) != 0 {
					t.Fatal("排队失权后仍有 Bot 回复")
				}
				t.Logf("排队中 %s 未启动，无 Bot 结果", run)
				return
			}
			deviceBase := "/v1/device/organizations/" + env.org
			route := deviceBase + "/runs/" + run
			if resp := env.anonymous("POST", deviceBase+"/offers/"+offers[run]+"/claim", device.session, nil); resp.Status != 200 {
				t.Fatalf("设备领取失败 %d %s", resp.Status, resp.Body)
			}
			if resp := env.anonymous("POST", route+"/start", device.session, map[string]any{"generation": 1}); resp.Status != 200 {
				t.Fatalf("设备启动失败 %d %s", resp.Status, resp.Body)
			}
			revoke()
			// 重放同一设备结果，只能有一条拒投记录和一条安全答复。
			result := map[string]any{"id": qcNewID(t), "generation": 1, "status": "SUCCEEDED", "output": "不应投递的结果"}
			for range 2 {
				if resp := env.anonymous("POST", route+"/result", device.session, result); resp.Status != 200 {
					t.Fatalf("设备回调失败 %d %s", resp.Status, resp.Body)
				}
			}
			denials := env.count("SELECT count(*) FROM openfox.bot_access_events WHERE run_id=$1 AND action='denied' AND object_kind='reply' AND coalesce(space_id::text,'')=$2", run, source.ID)
			replies := env.count("SELECT count(*) FROM openfox.messages WHERE conversation_id=$1 AND author_bot_id=$2 AND body=$3", chat.ID, bot.ID, bots.AccessDenied)
			leaked := env.count("SELECT count(*) FROM openfox.messages WHERE conversation_id=$1 AND body='不应投递的结果'", chat.ID)
			t.Logf("运行 %s 来源空间=%q 拒投审计=%d 拒绝回复=%d 受限结果=%d", run, source.ID, denials, replies, leaked)
			if denials != 1 || replies != 1 || leaked != 0 {
				t.Fatal("失权回投与审计不一致")
			}
		})
	}
}
