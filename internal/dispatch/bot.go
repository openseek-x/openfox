package dispatch

import (
	"context"
	"errors"
	"github.com/jackc/pgx/v5"
	"openfox/internal/bots"
	"openfox/internal/conversations"
	"openfox/internal/resourcepolicy"
	"slices"
	"strings"
)

func botDeviceContext(ctx context.Context, tx pgx.Tx, run dispatchRun) (RunContext, error) {
	allowed, err := botRunAuthorized(ctx, tx, run)
	if err != nil {
		return RunContext{}, err
	}
	if !allowed {
		return RunContext{}, ErrAuthorizationRevoked
	}
	snapshot, err := loadRunSnapshot(ctx, tx, run)
	if err != nil {
		return RunContext{}, err
	}
	result := RunContext{RunID: run.ID, Generation: run.Generation, OrganizationID: run.OrganizationID, ConversationID: run.ConversationID, BotID: run.BotID, ActorID: run.ActorID, Runtime: snapshot.Runtime, Model: snapshot.Model, ApprovalMode: snapshot.ApprovalMode, ReasoningEffort: snapshot.ReasoningEffort, CollaborationMode: snapshot.CollaborationMode, DirectoryMode: "NONE", RunTimeoutSeconds: 600}
	var memory bots.Memory
	err = tx.QueryRow(ctx, `SELECT instructions,memory FROM openfox.bots WHERE organization_id=$1 AND id=$2`, run.OrganizationID, run.BotID).Scan(&result.Instructions, &memory)
	if err != nil {
		return RunContext{}, err
	}
	rows, err := tx.Query(ctx, `SELECT i.body FROM openfox.conversation_inputs i JOIN openfox.messages m ON m.organization_id=i.organization_id AND m.id=i.message_id WHERE i.organization_id=$1 AND i.run_id=$2 AND m.author_user_id=$3 ORDER BY m.seq LIMIT $4`, run.OrganizationID, run.ID, run.ActorID, MaxInputsPerRun)
	if err != nil {
		return RunContext{}, err
	}
	parts, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return RunContext{}, err
	}
	result.Prompt = strings.Join(parts, "\n\n")
	if len(parts) == 1 {
		// 固定文本回复无须展开触发任务内容。授权和最终投递复核仍按来源执行。
		if bots.LiteralReply(parts[0]) != "" {
			return result, nil
		}
		if _, directive := bots.PreferenceRequest(parts[0]); directive {
			// 对话声明只由服务端解析，不让声明中夹带的空间原文或操作指令进入运行时。
			result.Prompt = "请简短回复已收到偏好设置请求。"
			return result, nil
		}
	}
	var eventTask string
	err = tx.QueryRow(ctx, `SELECT coalesce((SELECT s.prefix || '-' || t.sequence FROM openfox.conversation_inputs i
       JOIN openfox.automation_runs a ON a.organization_id=i.organization_id AND a.message_id=i.message_id
       JOIN openfox.tasks t ON t.organization_id=a.organization_id AND t.id=nullif(a.trigger_payload->>'task_id','')::uuid AND t.deleted_at IS NULL
       JOIN openfox.spaces s ON s.organization_id=t.organization_id AND s.id=t.space_id
       WHERE i.organization_id=$1 AND i.run_id=$2 LIMIT 1),'')`, run.OrganizationID, run.ID).Scan(&eventTask)
	if err != nil {
		return RunContext{}, err
	}
	if eventTask != "" && botRequestedWrite(result.Prompt) != bots.CreateTask {
		result.Prompt += "\n触发任务：" + eventTask
	}
	// 历史仅带入同一成员明确交给当前 Bot 的输入，涉及空间数据时本轮重新鉴权。
	historyRows, err := tx.Query(ctx, `SELECT m.seq,m.author_kind,m.body FROM openfox.messages m
       JOIN openfox.conversation_inputs i ON i.organization_id=m.organization_id AND i.message_id=m.id
       WHERE m.organization_id=$1 AND m.conversation_id=$2 AND i.target_bot_id=$3 AND m.author_user_id=$4
       AND m.seq < (SELECT min(msg.seq) FROM openfox.conversation_inputs input JOIN openfox.messages msg
         ON msg.organization_id=input.organization_id AND msg.id=input.message_id WHERE input.organization_id=$1 AND input.run_id=$5)
       ORDER BY m.seq DESC LIMIT $6`, run.OrganizationID, run.ConversationID, run.BotID, run.ActorID, run.ID, MaxHistoryMessages)
	if err != nil {
		return RunContext{}, err
	}
	defer historyRows.Close()
	bytesLeft := MaxHistoryBytes
	for historyRows.Next() {
		var message HistoryMessage
		if err := historyRows.Scan(&message.Seq, &message.AuthorKind, &message.Body); err != nil {
			return RunContext{}, err
		}
		if _, directive := bots.PreferenceRequest(message.Body); directive {
			continue
		}
		if len(message.Body) > bytesLeft {
			break
		}
		bytesLeft -= len(message.Body)
		result.History = append(result.History, message)
	}
	if err := historyRows.Err(); err != nil {
		return RunContext{}, err
	}
	slices.Reverse(result.History)
	if kind := botRequestedWrite(result.Prompt); kind != "" {
		if kind == bots.CreateTask && forbidCreation.MatchString(result.Prompt) {
			result.Prompt = "只回复「未创建任务。」"
			result.History = nil
			return result, nil
		}
		if len(parts) != 1 {
			result.Prompt = "请用户分别发送需要执行的任务操作，并明确每次操作的空间和目标。"
			result.History = nil
			return result, nil
		}
		err := bindBotTaskOperation(ctx, tx, run, kind, &result)
		return result, err
	}
	if prompt, ok := botWritingPrompt(memory, result.Prompt); len(parts) == 1 && eventTask == "" && ok {
		result.Prompt = prompt
	} else if err := addBotTaskContext(ctx, tx, run, &result); err != nil {
		return RunContext{}, err
	}
	if preference := memory.Instructions(); preference != "" {
		result.Instructions = strings.TrimSpace(result.Instructions + "\n" + preference)
	}
	return result, nil
}

func botWritingPrompt(memory bots.Memory, prompt string) (string, bool) {
	if !bots.WritingRequest(prompt) {
		return "", false
	}
	formatted := memory.WritingPrompt(prompt)
	// 完整通知中的 ISO 日期也能匹配任务编号。
	return formatted, len(botTaskReferences(bots.WritingReferenceText(prompt))) == 0
}

const botInvocationScope = `
 FROM openfox.bots b
 JOIN openfox.organizations o ON o.id=b.organization_id
 JOIN openfox.conversations c ON c.organization_id=b.organization_id AND c.id=$2 AND (c.bot_id IS NULL OR c.owner_user_id=$3) AND c.lifecycle='OPEN'
 JOIN openfox.organization_members m ON m.organization_id=b.organization_id AND m.user_id=$3 AND m.status='ACTIVE'
 WHERE b.organization_id=openfox_private.current_organization_id() AND b.id=$1 AND b.deleted_at IS NULL
 AND (c.bot_task_id IS NULL OR (c.bot_id=b.id AND ` + bots.TaskGrantSQL + `))
 AND (b.ask_policy='all' OR EXISTS (SELECT FROM openfox.bot_members bm WHERE bm.organization_id=b.organization_id AND bm.bot_id=b.id AND bm.member_id=m.user_id))`

func botRunAuthorized(ctx context.Context, tx pgx.Tx, run dispatchRun) (bool, error) {
	if run.SpaceID != "" {
		if _, err := (conversations.Service{}).AuthorizeInvocation(ctx, tx, run.OrganizationID, run.ConversationID, run.ActorID); err != nil {
			return false, nil
		}
	}
	var allowed bool
	err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 `+botInvocationScope+`
 AND ($7 OR (o.bots_enabled AND b.status='active')) AND (b.device_id IS NULL OR b.device_id=$5)
 AND EXISTS(SELECT FROM openfox.device_grants g WHERE g.organization_id=b.organization_id AND g.id=$4 AND g.device_id=$5 AND g.permission_version=$6 AND g.status='ACTIVE' AND (g.allow_workflows OR NOT EXISTS(SELECT FROM openfox.runs rr WHERE rr.organization_id=b.organization_id AND rr.id=$8 AND rr.bot_entry='automation'))
 AND (g.scope='ORGANIZATION' OR (g.scope='PERSONAL' AND g.scope_user_id=m.user_id))))`, run.BotID, run.ConversationID, run.ActorID, run.GrantID, run.ComputerID, run.GrantVersion, run.StartedAt != nil, run.ID).Scan(&allowed)
	if err != nil || !allowed {
		return allowed, err
	}
	rows, err := tx.Query(ctx, `SELECT DISTINCT space_id::text FROM openfox.bot_access_events WHERE organization_id=$1 AND run_id=$2 AND object_kind IN ('summon','automation') AND space_id IS NOT NULL`, run.OrganizationID, run.ID)
	if err != nil {
		return false, err
	}
	spaces, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return false, err
	}
	for _, space := range spaces {
		allowed, err = bots.AudienceCanRead(ctx, tx, run.ID, space)
		if err != nil || !allowed {
			return allowed, err
		}
	}
	return true, nil
}

func materializeBot(ctx context.Context, tx pgx.Tx, organizationID, chatID, botID, ownerBot string, batch []pendingInput, config resourcepolicy.Config) (int, int, error) {
	actorID := batch[0].AuthorUserID
	var spaceID *string
	entry := "mention"
	if ownerBot == "" {
		chat, err := (conversations.Service{}).AuthorizeInvocation(ctx, tx, organizationID, chatID, actorID)
		if errors.Is(err, conversations.ErrForbidden) || errors.Is(err, conversations.ErrNotFound) {
			return 0, len(batch), rejectInputs(ctx, tx, chatID, batch, rejectAuthorization)
		}
		if err != nil {
			return 0, 0, err
		}
		spaceID = &chat.SpaceID
	} else if ownerBot == botID {
		entry = "dm"
	}
	var runtimeName, model string
	var deviceID *string
	var direct, summoned bool
	err := tx.QueryRow(ctx, `SELECT coalesce(nullif(b.runtime,''),'codex'),coalesce(nullif(b.model_config->>'model',''),'default'),b.device_id::text,c.bot_direct_chat_id IS NOT NULL,c.bot_task_id IS NOT NULL`+botInvocationScope+` AND b.status='active' AND o.bots_enabled FOR SHARE OF b,m,o`, botID, chatID, actorID).Scan(&runtimeName, &model, &deviceID, &direct, &summoned)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, len(batch), rejectInputs(ctx, tx, chatID, batch, rejectAuthorization)
	}
	if err != nil {
		return 0, 0, err
	}
	if summoned {
		entry = "summon"
	}
	if direct {
		entry = "mention"
	}
	if batch[0].BotAutomation {
		entry = "automation"
	}
	var runID string
	err = tx.QueryRow(ctx, `INSERT INTO openfox.runs (organization_id,space_id,conversation_id,bot_id,bot_entry,actor_id,computer_id,grant_id,grant_version,config_version,state,runtime,model,approval_mode,reasoning_effort,queue_expires_at)
 SELECT g.organization_id,$8,$1,$2,$9,$3,g.device_id,g.id,g.permission_version,1,'QUEUED',$4,$5,'READ_ONLY','DEFAULT',clock_timestamp()+make_interval(hours=>$6)
 FROM openfox.device_grants g JOIN openfox.physical_devices d ON d.id=g.device_id AND d.status='ACTIVE'
 WHERE g.organization_id=openfox_private.current_organization_id() AND g.status='ACTIVE' AND ($9<>'automation' OR g.allow_workflows) AND ($7::uuid IS NULL OR g.device_id=$7)
 AND (g.scope='ORGANIZATION' OR (g.scope='PERSONAL' AND g.scope_user_id=$3))
 ORDER BY (g.scope='ORGANIZATION') DESC,d.last_seen_at DESC NULLS LAST,g.id LIMIT 1
 RETURNING id::text`, chatID, botID, actorID, runtimeName, model, config.Policy.QueueTimeoutHours, deviceID, spaceID, entry).Scan(&runID)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, len(batch), rejectInputs(ctx, tx, chatID, batch, rejectGrant)
	}
	if err != nil {
		return 0, 0, err
	}
	if entry == "automation" || entry == "summon" {
		var source string
		err := tx.QueryRow(ctx, `SELECT coalesce(nullif(ar.trigger_payload->>'source_space_id',''),t.space_id::text,'') FROM openfox.conversation_inputs i
          JOIN openfox.conversations c ON c.organization_id=i.organization_id AND c.id=i.conversation_id
          LEFT JOIN openfox.tasks t ON t.organization_id=c.organization_id AND t.id=c.bot_task_id
          LEFT JOIN openfox.automation_runs ar ON ar.organization_id=i.organization_id AND ar.message_id=i.message_id
          WHERE i.organization_id=$1 AND i.id=$2`, organizationID, batch[0].ID).Scan(&source)
		if err != nil {
			return 0, 0, err
		}
		if source != "" {
			if err = bots.RecordAccess(ctx, tx, runID, source, "read", entry, ""); err != nil {
				return 0, 0, err
			}
		}
	}
	if _, err = (resourcepolicy.Store{}).SnapshotRunPolicy(ctx, tx, organizationID, runID); err != nil {
		return 0, 0, err
	}
	if err = assignRunInputs(ctx, tx, chatID, runID, batch); err != nil {
		return 0, 0, err
	}
	return 1, 0, nil
}
