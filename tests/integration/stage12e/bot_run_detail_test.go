package stage12e

import (
	"testing"

	"openfox/internal/bots"
)

func TestBotRunConversationAccess(t *testing.T) {
	env := newQcEnv(t)
	admin, member := env.admin(), env.member()
	device := env.registerDevice(env.owner(), env.org)
	space, agent := env.seedAgent(env.owner(), env.org, qcOwnerID, device.ID)
	var bot, host, shared, direct struct{ ID string }
	admin.must(201, "POST", "bots", map[string]string{"name": "Audit"}, &bot)
	admin.must(201, "POST", "bots", map[string]string{"name": "Host"}, &host)
	sharedInput := map[string]string{"space_id": space, "agent_id": agent, "visibility": "SHARED"}
	member.must(201, "POST", "conversations", sharedInput, &shared)
	member.must(204, "PUT", "conversations/"+shared.ID+"/members/"+qcAdminID, map[string]string{"access_level": "VIEWER"}, nil)
	member.must(201, "POST", "conversations/"+shared.ID+"/messages", map[string]any{"body": "Space marker", "client_message_id": qcNewID(t), "mentions": []map[string]string{{"bot_id": bot.ID}}}, nil)
	member.must(200, "POST", "direct-chats", map[string]string{"user_id": qcAdminID}, &direct)
	member.must(200, "POST", "direct-chats/"+direct.ID+"/messages", map[string]string{"body": "Direct marker", "client_message_id": qcNewID(t), "bot_id": bot.ID}, nil)

	private := func(client *qcClient, hostID, marker string) string {
		var chat bots.Chat
		path := "bots/" + hostID + "/chats"
		client.must(201, "POST", path, map[string]bool{"main": true}, &chat)
		client.must(201, "POST", path+"/"+chat.ID+"/messages", bots.SendInput{Body: marker, ClientID: qcNewID(t), BotID: bot.ID}, nil)
		return chat.ID
	}
	ownID := private(admin, bot.ID, "Own marker")
	otherID := private(member, bot.ID, "Private marker")
	hostID := private(admin, host.ID, "Host marker")
	env.pass(env.worker(), env.org)

	var directThread string
	env.scalar(&directThread, "SELECT id FROM openfox.conversations WHERE organization_id=$1 AND bot_direct_chat_id=$2", env.org, direct.ID)
	check := func(client *qcClient, thread string, want *bots.RunConversation) {
		t.Helper()
		var runID string
		env.scalar(&runID, "SELECT id FROM openfox.runs WHERE organization_id=$1 AND conversation_id=$2 AND bot_id=$3", env.org, thread, bot.ID)
		var detail bots.RunDetail
		client.must(200, "GET", "bots/"+bot.ID+"/runs/"+runID, nil, &detail)
		if detail.ConversationID != thread || (want == nil) != (detail.Conversation == nil) || (want != nil && *want != *detail.Conversation) {
			t.Fatalf("unexpected target for %s: got %+v, want %+v", thread, detail.Conversation, want)
		}
	}
	check(admin, ownID, &bots.RunConversation{Kind: "bot", ID: ownID, BotID: bot.ID})
	check(admin, otherID, nil)
	check(member, otherID, &bots.RunConversation{Kind: "bot", ID: otherID, BotID: bot.ID})
	check(admin, shared.ID, &bots.RunConversation{Kind: "space", ID: shared.ID})
	check(admin, hostID, &bots.RunConversation{Kind: "bot", ID: hostID, BotID: host.ID})
	check(admin, directThread, &bots.RunConversation{Kind: "direct", ID: direct.ID})
	check(env.owner(), directThread, nil)
	member.must(204, "DELETE", "conversations/"+shared.ID+"/members/"+qcAdminID, nil, nil)
	check(admin, shared.ID, nil)
}
