package stage12e

import (
	"net/http"
	"openfox/internal/bots"
	"testing"
)

func TestOrganizationBotCatalog(t *testing.T) {
	env := newQcEnv(t)
	admin, member := env.admin(), env.member()
	device := env.registerDevice(env.owner(), env.org)
	env.mustHeartbeat(device, map[string]any{"runtimes": map[string]any{"codex": map[string]any{"runnable": true, "approval_modes": []string{"READ_ONLY"}}}})
	input := map[string]string{"name": "Helper"}
	member.expectError(403, "BOT_FORBIDDEN", "POST", "bots", input)
	var created struct {
		ID string `json:"id"`
	}
	admin.must(201, "POST", "bots", input, &created)
	path := "bots/" + created.ID
	var mainChat, replay, extra bots.Chat
	member.must(201, "POST", path+"/chats", map[string]any{"main": true}, &mainChat)
	member.must(201, "POST", path+"/chats", map[string]any{"main": true}, &replay)
	member.must(201, "POST", path+"/chats", map[string]any{"title": "Second"}, &extra)
	if mainChat.ID == "" || replay.ID != mainChat.ID || extra.ID == mainChat.ID {
		t.Fatal("unexpected bot conversation identity")
	}
	var chats struct {
		Chats []bots.Chat `json:"chats"`
	}
	messagesPath := path + "/chats/" + mainChat.ID + "/messages"
	inputMessage := bots.SendInput{Body: "Hello", ClientID: qcNewID(t)}
	var first, duplicate bots.Message
	member.must(201, "POST", messagesPath, inputMessage, &first)
	member.must(201, "POST", messagesPath, inputMessage, &duplicate)
	if first.ID == "" || first.ID != duplicate.ID || first.Sequence != duplicate.Sequence {
		t.Fatalf("retry created another message: %+v, %+v", first, duplicate)
	}
	if count := env.count("SELECT count(*) FROM openfox.conversation_inputs WHERE organization_id=$1 AND message_id=$2", env.org, first.ID); count != 1 {
		t.Fatalf("run inputs for retried message = %d", count)
	}
	env.exec(`INSERT INTO openfox.organization_capacity(organization_id,max_slots) VALUES($1,2) ON CONFLICT(organization_id) DO UPDATE SET max_slots=2`, env.org)
	worker := env.worker()
	offers := env.pass(worker, env.org)
	env.pass(worker, env.org)
	var runID string
	env.scalar(&runID, `SELECT id::text FROM openfox.runs WHERE organization_id=$1 AND bot_id=$2`, env.org, created.ID)
	if offers[runID] == "" {
		t.Fatalf("bot offer missing: %s", env.waitReason(env.org, runID))
	}
	base := "/v1/device/organizations/" + env.org
	claim := env.anonymous("POST", base+"/offers/"+offers[runID]+"/claim", device.session, nil)
	if claim.Status != 200 {
		t.Fatalf("bot claim: %d %s", claim.Status, claim.Body)
	}
	rc := env.anonymous("GET", base+"/runs/"+runID+"/context?generation=1", device.session, nil)
	if rc.Status != 200 {
		t.Fatalf("bot context: %d %s", rc.Status, rc.Body)
	}
	var context struct {
		Bot    string `json:"bot_id"`
		Prompt string `json:"prompt"`
		Agent  string `json:"agent_id"`
	}
	rc.decode(t, &context)
	if context.Bot != created.ID || context.Agent != "" || context.Prompt != "Hello" {
		t.Fatalf("unexpected bot context: %+v", context)
	}
	if count := env.count(`SELECT count(*) FROM openfox.runs r JOIN openfox.execution_triggers t ON t.organization_id=r.organization_id AND t.run_id=r.id WHERE r.organization_id=$1 AND r.bot_id=$2 AND r.actor_id=$3 AND r.conversation_id=$4 AND r.agent_id IS NULL AND r.space_id IS NULL`, env.org, created.ID, qcMemberID, mainChat.ID); count != 1 {
		t.Fatalf("bot runs for retried input = %d", count)
	}
	started := env.anonymous("POST", base+"/runs/"+runID+"/start", device.session, map[string]any{"generation": 1})
	if started.Status != 200 {
		t.Fatalf("bot start: %d %s", started.Status, started.Body)
	}
	var permit struct {
		Token string `json:"execution_token"`
	}
	started.decode(t, &permit)
	if permit.Token == "" {
		t.Fatal("no bot execution token")
	}
	space, agentID := env.seedAgent(env.owner(), env.org, qcOwnerID, device.ID)
	tasks := in(env.org, "spaces/"+space+"/tasks")
	checkRead := func(want int) {
		t.Helper()
		got := env.anonymous("GET", tasks, permit.Token, nil)
		if got.Status != want {
			t.Fatalf("bot tasks: got %d want %d: %s", got.Status, want, got.Body)
		}
	}
	checkRead(403)
	admin.must(204, "PUT", path+"/space-grants/"+space, map[string]string{"permission": "read"}, nil)
	checkRead(200)
	var privateSpace struct {
		ID string `json:"id"`
	}
	env.owner().must(201, "POST", "spaces", map[string]any{"name": "Private " + qcSuffix(t), "prefix": qcPrefix(t), "visibility": "private"}, &privateSpace)
	admin.must(204, "PUT", path+"/space-grants/"+privateSpace.ID, map[string]string{"permission": "write"}, nil)
	privateTasks := in(env.org, "spaces/"+privateSpace.ID+"/tasks")
	denied := env.anonymous("GET", privateTasks, permit.Token, nil)
	if denied.Status != 403 {
		t.Fatalf("private member read returned %d: %s", denied.Status, denied.Body)
	}
	if env.count("SELECT count(*) FROM openfox.bot_access_events WHERE organization_id=$1 AND run_id=$2 AND space_id=$3 AND action='denied'", env.org, runID, privateSpace.ID) == 0 {
		t.Fatal("private member denial missing from audit")
	}
	admin.must(204, "DELETE", path+"/space-grants/"+privateSpace.ID, nil, nil)
	var taskData struct {
		ID string `json:"id"`
	}
	createKey := qcNewID(t)
	bearer := &qcClient{env: env, http: http.DefaultClient}
	post := func() qcResponse {
		return bearer.do("POST", tasks, map[string]any{"title": "Bot write"}, "Authorization", "Bearer "+permit.Token, "Idempotency-Key", createKey)
	}
	if got := post(); got.Status != 403 {
		t.Fatalf("read-only write: %d %s", got.Status, got.Body)
	}
	admin.must(204, "PUT", path+"/space-grants/"+space, map[string]string{"permission": "write"}, nil)
	pending := post()
	if pending.Status != 409 {
		t.Fatalf("expected pending confirmation: %d %s", pending.Status, pending.Body)
	}
	if count := env.count("SELECT count(*) FROM openfox.tasks WHERE organization_id=$1 AND title='Bot write'", env.org); count != 0 {
		t.Fatalf("write before confirmation: %d", count)
	}
	var queue struct{ Confirmations []struct{ ID string } }
	member.must(200, "GET", path+"/confirmations", nil, &queue)
	if len(queue.Confirmations) != 1 {
		t.Fatalf("pending confirmations: %+v", queue)
	}
	decision := path + "/confirmations/" + queue.Confirmations[0].ID
	admin.expectError(404, "NOT_FOUND", "POST", decision, map[string]bool{"confirm": true})
	var applied map[string]string
	member.must(201, "POST", decision, map[string]bool{"confirm": true}, &applied)
	member.must(201, "POST", decision, map[string]bool{"confirm": true}, &applied)
	if applied["state"] != "confirmed" || env.count("SELECT count(*) FROM openfox.tasks WHERE organization_id=$1 AND title='Bot write'", env.org) != 1 {
		t.Fatalf("confirmed result: %+v", applied)
	}
	currentID := applied["result_id"]
	for _, state := range []string{"rejected", "denied"} {
		createKey = qcNewID(t)
		got := post()
		if got.Status != 409 {
			t.Fatalf("write request: %s", got.Body)
		}
		member.must(200, "GET", path+"/confirmations", nil, &queue)
		if len(queue.Confirmations) != 1 {
			t.Fatal(queue)
		}
		if state == "denied" {
			admin.must(204, "DELETE", path+"/space-grants/"+space, nil, nil)
		}
		member.must(201, "POST", path+"/confirmations/"+queue.Confirmations[0].ID, map[string]bool{"confirm": state == "denied"}, &applied)
		if applied["state"] != state {
			t.Fatal(applied)
		}
		if n := env.count("SELECT count(*) FROM openfox.tasks WHERE organization_id=$1 AND title='Bot write'", env.org); n != 1 {
			t.Fatal("unexpected write", n)
		}
	}
	admin.must(204, "PUT", path+"/space-grants/"+space, map[string]string{"permission": "write"}, nil)
	// 更新必须携带所见版本，并在确认后才生效。
	var current struct{ Version int }
	member.must(200, "GET", tasks+"/"+currentID, nil, &current)
	change := bearer.do("PATCH", tasks+"/"+currentID, map[string]any{"title": "确认后的标题", "version": current.Version}, "Authorization", "Bearer "+permit.Token, "Idempotency-Key", qcNewID(t))
	if change.Status != 409 || change.code() != "BOT_CONFIRMATION_REQUIRED" {
		t.Fatalf("update confirmation %d %s", change.Status, change.Body)
	}
	member.must(200, "GET", path+"/confirmations", nil, &queue)
	if len(queue.Confirmations) != 1 || env.count("SELECT count(*) FROM openfox.tasks WHERE id=$1 AND title='Bot write'", currentID) != 1 {
		t.Fatal("更新提前生效")
	}
	member.must(201, "POST", path+"/confirmations/"+queue.Confirmations[0].ID, map[string]bool{"confirm": true}, &applied)
	if applied["state"] != "confirmed" || env.count("SELECT count(*) FROM openfox.tasks WHERE id=$1 AND title='确认后的标题'", currentID) != 1 {
		t.Fatal("更新未生效")
	}
	admin.must(204, "PATCH", path, map[string]bool{"write_confirm": false}, nil)
	createKey = qcNewID(t)
	got := post()
	if got.Status != 201 {
		t.Fatalf("bot create: %d %s", got.Status, got.Body)
	}
	got.decode(t, &taskData)
	if count := env.count(`SELECT count(*) FROM openfox.task_activities WHERE organization_id=$1 AND task_id=$2 AND actor_id=$3 AND safe_diff->>'bot_id'=$4`, env.org, taskData.ID, qcMemberID, created.ID); count == 0 {
		t.Fatal("missing Bot task attribution")
	}
	comment := env.anonymous("POST", tasks+"/"+taskData.ID+"/comments", permit.Token, map[string]any{"body": "bot comment", "client_comment_id": qcNewID(t)})
	if comment.Status != 201 {
		t.Fatalf("bot comment: %d %s", comment.Status, comment.Body)
	}
	var named struct {
		Kind   string `json:"author_kind"`
		Bot    string `json:"author_bot_id"`
		Member string `json:"author_user_id"`
	}
	comment.decode(t, &named)
	if named.Kind != "BOT" || named.Bot != created.ID || named.Member != qcMemberID {
		t.Fatalf("comment attribution: %+v", named)
	}
	if got := env.anonymous("DELETE", tasks+"/"+taskData.ID, permit.Token, nil); got.Status != 403 {
		t.Fatalf("bot task delete: %d", got.Status)
	}
	if count := env.count(`SELECT count(*) FROM openfox.bot_access_events WHERE run_id=$1 AND space_id=$2 AND object_id=$3 AND object_kind='task.delete' AND action='denied'`, runID, space, taskData.ID); count != 1 {
		t.Fatal("missing task deletion denial")
	}
	admin.must(204, "DELETE", path+"/space-grants/"+space, nil, nil)
	checkRead(403)
	if got := post(); got.Status != 403 {
		t.Fatalf("revoked write replay: %d", got.Status)
	}
	if got := env.anonymous("GET", "/v1/me", permit.Token, nil); got.Status != 403 {
		t.Fatalf("unexpected unscoped read: %d", got.Status)
	}
	if count := env.count(`SELECT count(*) FROM openfox.bot_access_events WHERE organization_id=$1 AND run_id=$2 AND action='denied'`, env.org, runID); count < 3 {
		t.Fatalf("missing denial audits: %d", count)
	}
	done := env.anonymous("POST", base+"/runs/"+runID+"/result", device.session, map[string]any{"id": qcNewID(t), "generation": 1, "status": "SUCCEEDED", "output": "Hello from Bot"})
	if done.Status != 200 {
		t.Fatalf("bot result: %d %s", done.Status, done.Body)
	}
	admin.must(200, "GET", path+"/runs/"+runID, nil, nil)
	member.must(200, "GET", path+"/runs/"+runID, nil, nil)
	env.guest().expectError(403, "BOT_FORBIDDEN", "GET", path+"/runs/"+runID, nil)
	var thread struct {
		Messages []bots.Message `json:"messages"`
	}
	member.must(200, "GET", messagesPath, nil, &thread)
	if len(thread.Messages) != 2 || thread.Messages[1].Author != "BOT" || thread.Messages[1].Body != bots.AccessDenied {
		t.Fatalf("bot reply missing: %+v", thread)
	}
	var direct, agentChat struct {
		ID string `json:"id"`
	}
	member.must(200, "POST", "direct-chats", map[string]string{"user_id": qcAdminID}, &direct)
	member.must(200, "POST", "direct-chats/"+direct.ID+"/messages", map[string]any{"body": "DM mention", "client_message_id": qcNewID(t), "bot_id": created.ID}, nil)
	member.must(201, "POST", "conversations", map[string]string{"space_id": space, "agent_id": agentID, "visibility": "PRIVATE"}, &agentChat)
	member.must(201, "POST", "conversations/"+agentChat.ID+"/messages", map[string]any{"body": "Chat mention", "client_message_id": qcNewID(t), "mentions": []map[string]string{{"bot_id": created.ID}}}, nil)
	for range 2 {
		pass, err := worker.RunOnce(env.ctx)
		if err != nil {
			t.Fatal(err)
		}
		offers = map[string]string{}
		for _, offered := range pass.Offers {
			if offered.OrganizationID == env.org {
				offers[offered.RunID] = offered.OfferID
			}
		}
		if len(offers) != 1 {
			t.Fatalf("expected a single bot reservation for two mentions: %+v", offers)
		}
		for mentionRun, offer := range offers {
			for _, step := range []struct {
				path  string
				input any
			}{{"/offers/" + offer + "/claim", nil}, {"/runs/" + mentionRun + "/start", map[string]int{"generation": 1}}, {"/runs/" + mentionRun + "/result", map[string]any{"id": qcNewID(t), "generation": 1, "status": "SUCCEEDED", "output": "Mention replied"}}} {
				got := env.anonymous("POST", base+step.path, device.session, step.input)
				if got.Status != 200 {
					t.Fatalf("mention lifecycle: %s = %d %s", step.path, got.Status, got.Body)
				}
			}
		}
	}
	if count := env.count(`SELECT count(*) FROM openfox.runs WHERE organization_id=$1 AND bot_id=$2 AND bot_entry='mention' AND state='SUCCEEDED'`, env.org, created.ID); count != 2 {
		t.Fatalf("completed mentions = %d", count)
	}
	var peerThread struct {
		Messages []struct {
			Bot  string `json:"author_bot_id"`
			Body string `json:"body"`
		} `json:"messages"`
	}
	admin.must(200, "GET", "direct-chats/"+direct.ID+"/messages", nil, &peerThread)
	if len(peerThread.Messages) != 2 || peerThread.Messages[1].Bot != created.ID || peerThread.Messages[1].Body != "Mention replied" {
		t.Fatalf("direct reply missing: %+v", peerThread)
	}
	if count := env.count(`SELECT count(*) FROM openfox.messages WHERE organization_id=$1 AND conversation_id=$2 AND author_bot_id=$3 AND body='Mention replied'`, env.org, agentChat.ID, created.ID); count != 1 {
		t.Fatalf("agent thread bot replies = %d", count)
	}
	admin.expectError(403, "BOT_FORBIDDEN", "GET", messagesPath, nil)
	admin.must(200, "GET", path+"/chats", nil, &chats)
	if len(chats.Chats) != 0 {
		t.Fatal("another member's private conversation is visible")
	}
	admin.expectError(409, "BOT_NAME_CONFLICT", "POST", "bots", map[string]string{"name": "hELPER"})
	var item bots.Bot
	member.must(200, "GET", path, nil, &item)
	if item.Name != "Helper" || item.GrantCount != 0 || item.AskPolicy != "all" {
		t.Fatalf("created bot: %+v", item)
	}
	admin.must(204, "PUT", path+"/members", bots.MemberSelection{AskPolicy: "members", MemberIDs: []string{qcOwnerID}}, nil)
	ownerDenied := member.expectError(403, "BOT_FORBIDDEN", "GET", path, nil)
	var deniedPayload struct {
		Error struct {
			Details map[string]any `json:"details"`
		} `json:"error"`
	}
	ownerDenied.decode(t, &deniedPayload)
	if len(deniedPayload.Error.Details) != 1 || deniedPayload.Error.Details["owner_name"] != qcEmail(qcAdminID) {
		t.Fatalf("restricted bot contact: %v", deniedPayload.Error.Details)
	}
	absent := member.expectError(403, "BOT_FORBIDDEN", "GET", "bots/"+qcNewID(t), nil)
	deniedPayload.Error.Details = nil
	absent.decode(t, &deniedPayload)
	if len(deniedPayload.Error.Details) > 0 {
		t.Fatal("unexpected owner for unknown bot")
	}
	admin.expectError(400, "BOT_OWNER_INVALID", "PATCH", path, map[string]string{"owner_id": qcMemberID})
	var page struct {
		Bots []bots.Bot `json:"bots"`
	}
	member.must(200, "GET", "bots", nil, &page)
	if len(page.Bots) != 0 {
		t.Fatalf("member saw restricted bot: %+v", page)
	}
	admin.must(204, "PATCH", path, map[string]string{"status": "disabled"}, nil)
	admin.must(200, "GET", "bots?usable=true", nil, &page)
	if len(page.Bots) != 0 {
		t.Fatal("disabled bot in mention choices")
	}
	admin.must(204, "PUT", "bots/settings", map[string]bool{"enabled": false}, nil)
	admin.expectError(409, "BOT_DISABLED", "POST", "bots", input)
	admin.must(204, "PUT", "bots/settings", map[string]bool{"enabled": true}, nil)
	admin.expectError(400, "INVALID_REQUEST", "DELETE", path, map[string]string{"confirm_name": "other"})
	admin.must(204, "DELETE", path, map[string]string{"confirm_name": "Helper"}, nil)
	member.expectError(403, "BOT_FORBIDDEN", "GET", messagesPath, nil)
	admin.must(201, "POST", "bots", input, &created)
}

func TestBotPrivateMentionAndDeletedHistory(t *testing.T) {
	env := newQcEnv(t)
	admin, member := env.admin(), env.member()
	var primary, other struct {
		ID string `json:"id"`
	}
	admin.must(201, "POST", "bots", map[string]string{"name": "Primary"}, &primary)
	admin.must(201, "POST", "bots", map[string]string{"name": "Other"}, &other)
	path := "bots/" + primary.ID
	var chat bots.Chat
	member.must(201, "POST", path+"/chats", map[string]bool{"main": true}, &chat)
	messages := path + "/chats/" + chat.ID + "/messages"
	input := bots.SendInput{ClientID: qcNewID(t), Body: "@Other hello", BotID: other.ID}
	member.must(201, "POST", messages, input, nil)
	member.must(201, "POST", messages, input, nil)
	if env.count("SELECT count(*) FROM openfox.conversation_inputs WHERE organization_id=$1 AND conversation_id=$2 AND target_bot_id=$3", env.org, chat.ID, other.ID) != 1 {
		t.Fatal("unexpected mention target or retry count")
	}
	input.BotID = ""
	member.expectError(400, "INVALID_REQUEST", "POST", messages, input)
	admin.must(204, "DELETE", path, map[string]string{"confirm_name": "Primary"}, nil)
	var chats struct {
		Chats []bots.Chat `json:"chats"`
	}
	member.must(200, "GET", path+"/chats", nil, &chats)
	if len(chats.Chats) != 1 || !chats.Chats[0].Deleted {
		t.Fatal("missing deleted chat history")
	}
	member.must(200, "GET", messages, nil, nil)
	member.expectError(409, "BOT_DISABLED", "POST", messages, input)
	env.owner().expectError(403, "BOT_FORBIDDEN", "GET", messages, nil)
}
