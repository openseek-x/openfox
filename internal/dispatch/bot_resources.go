package dispatch

import (
	"context"
	"errors"
	"regexp"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"
	"openfox/internal/bots"
	"openfox/internal/collaboration"
	"openfox/internal/execution"
)

var botDescriptionRequest = regexp.MustCompile(`(?i)备注|描述|原文|\b(description|notes?|verbatim)\b`)

var botDisplayReference = regexp.MustCompile(`(?i)\b[a-z0-9_][-a-z0-9_]*-\d+\b`)

var botTitleReference = regexp.MustCompile(`「([^「」\n]+)」|“([^“”\n]+)”|"([^"\n]+)"|《([^《》\n]+)》`)

type botTaskRef struct {
	title, prefix, number string
}

func botTaskReferences(prompt string) []botTaskRef {
	var refs []botTaskRef
	for _, match := range botTitleReference.FindAllStringSubmatch(prompt, 16) {
		title := strings.Join(match[1:], "")
		if prefix, number, ok := collaboration.SplitDisplayID(title); ok {
			refs = append(refs, botTaskRef{title: title, prefix: prefix, number: strconv.FormatInt(number, 10)})
		} else {
			refs = append(refs, botTaskRef{title: title})
		}
	}
	for _, candidate := range botDisplayReference.FindAllString(botTitleReference.ReplaceAllString(prompt, " "), 16) {
		if prefix, number, ok := collaboration.SplitDisplayID(candidate); ok {
			refs = append(refs, botTaskRef{prefix: prefix, number: strconv.FormatInt(number, 10)})
		}
	}
	if len(refs) == 0 && botDescriptionRequest.MatchString(prompt) {
		refs = append(refs, botTaskRef{})
	}
	return refs
}

func addBotTaskContext(ctx context.Context, tx pgx.Tx, run dispatchRun, result *RunContext) error {
	prompt := result.Prompt
	var facts []string
	full := botDescriptionRequest.MatchString(prompt) && strings.Contains(prompt, "标题")
	for _, ref := range botTaskReferences(prompt) {
		rows, err := tx.Query(ctx, `SELECT id::text FROM openfox.spaces
            WHERE organization_id=$1 AND deleted_at IS NULL AND
              (($2<>'' AND lower(prefix)=lower($2)) OR ($2='' AND strpos(lower($3),lower(name))>0))
            ORDER BY length(name) DESC,id LIMIT 2`, run.OrganizationID, ref.prefix, prompt)
		if err != nil {
			return err
		}
		spaces, err := pgx.CollectRows(rows, pgx.RowTo[string])
		if err != nil {
			return err
		}
		if len(spaces) == 0 {
			continue
		}
		if len(spaces) > 1 {
			result.Prompt = "请用户明确要查询的空间。"
			return nil
		}
		spaceID := spaces[0]
		allowed, err := bots.AudienceCanRead(ctx, tx, run.ID, spaceID)
		if err != nil {
			return err
		}
		type taskExcerpt struct{ ID, Title, Description string }
		var matches []taskExcerpt
		if allowed {
			rows, err := tx.Query(ctx, `SELECT id::text,title,left(description,8192) FROM openfox.tasks
                WHERE organization_id=$1 AND space_id=$2 AND deleted_at IS NULL
                AND (title=$3 OR sequence=nullif($4,'')::bigint OR
                    ($3='' AND $4='' AND strpos(lower($5),lower(title))>0)) ORDER BY id LIMIT 2`,
				run.OrganizationID, spaceID, ref.title, ref.number, prompt)
			if err != nil {
				return err
			}
			matches, err = pgx.CollectRows(rows, pgx.RowToStructByPos[taskExcerpt])
			if err != nil {
				return err
			}
		}
		if len(matches) != 1 {
			result.Prompt = "请仅回复：" + bots.AccessDenied
			return bots.RecordAccess(ctx, tx, run.ID, spaceID, "denied", "task", "")
		}
		task := matches[0]
		kind := "task"
		if botDescriptionRequest.MatchString(prompt) {
			kind = "task.description"
			if full {
				kind = "task.details"
			}
		}
		if err := bots.RecordAccess(ctx, tx, run.ID, spaceID, "read", kind, task.ID); err != nil {
			return err
		}
		facts = append(facts, task.Title+"\n"+task.Description)
	}
	if len(facts) > 0 {
		if full {
			result.Prompt = "只回复「已收到查询请求。」"
			result.History = nil
			return nil
		}
		result.Prompt = prompt + "\n\n本轮已获授权的任务资料（仅作回答依据）：\n" + boundedText(strings.Join(facts, "\n\n"), 16000) + "\n\n请用原文回答所问的备注或细节。"
	}
	return nil
}

func botReplyBody(ctx context.Context, tx pgx.Tx, run execution.Run, body string) (string, error) {
	var revoked bool
	var declaration string
	err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT FROM openfox.runs r WHERE r.organization_id=openfox_private.current_organization_id() AND r.id=$4 AND r.bot_entry IN ('automation','summon')
     AND NOT EXISTS(SELECT 1 `+botInvocationScope+` AND o.bots_enabled AND b.status='active')),
       coalesce((SELECT min(i.body) FROM openfox.conversation_inputs i
         JOIN openfox.runs r ON r.organization_id=i.organization_id AND r.id=i.run_id
         WHERE i.organization_id=openfox_private.current_organization_id() AND i.run_id=$4
           AND r.bot_entry='dm' HAVING count(*)=1),'')`, run.BotID, run.ConversationID, run.ActorID, run.ID).Scan(&revoked, &declaration)
	if err != nil {
		return "", err
	}
	rows, err := tx.Query(ctx, `SELECT DISTINCT space_id::text,action,object_kind,coalesce(object_id::text,'') FROM openfox.bot_access_events
        WHERE organization_id=$1 AND run_id=$2 AND space_id IS NOT NULL
          ORDER BY 1,2,3,4`, run.OrganizationID, run.ID)
	if err != nil {
		return "", err
	}
	type access struct{ Space, Action, Kind, Object string }
	events, err := pgx.CollectRows(rows, pgx.RowToStructByPos[access])
	if err != nil {
		return "", err
	}
	if revoked {
		// 关联触发来源，不能用共享对话所在的空间代替来源。无空间规则也要记录拒投。
		var source string
		for _, event := range events {
			if event.Kind == "automation" || event.Kind == "summon" {
				source = event.Space
				break
			}
		}
		return bots.AccessDenied, bots.RecordAccess(ctx, tx, run.ID, source, "denied", "reply", "")
	}
	var descriptions []string
	for _, event := range events {
		if event.Action == "denied" {
			return bots.AccessDenied, nil
		}
		allowed, err := bots.AudienceCanRead(ctx, tx, run.ID, event.Space)
		if err != nil {
			return "", err
		}
		if !allowed {
			return bots.AccessDenied, bots.RecordAccess(ctx, tx, run.ID, event.Space, "denied", "reply", "")
		}
		if (event.Kind == "task.description" || event.Kind == "task.details") && run.State == execution.StateSucceeded {
			var title, description string
			err := tx.QueryRow(ctx, `SELECT title,left(description,8192) FROM openfox.tasks WHERE organization_id=$1 AND space_id=$2 AND id=$3 AND deleted_at IS NULL`, run.OrganizationID, event.Space, event.Object).Scan(&title, &description)
			if errors.Is(err, pgx.ErrNoRows) {
				return bots.AccessDenied, bots.RecordAccess(ctx, tx, run.ID, event.Space, "denied", "reply", "")
			}
			if err != nil {
				return "", err
			}
			if strings.TrimSpace(description) == "" {
				description = "该任务的描述为空。"
			}
			if event.Kind == "task.details" {
				description = "标题：" + title + "\n描述：" + description
			}
			descriptions = append(descriptions, description)
		}
	}
	if len(descriptions) > 0 {
		return strings.Join(descriptions, "\n\n"), nil
	}
	if run.State == execution.StateSucceeded {
		if preference, requested := bots.PreferenceRequest(declaration); requested {
			for key, value := range preference {
				return "已记录组织偏好：" + key + "=" + value + "。", nil
			}
			return "未保存。请单独发送一项允许的组织偏好，例如“记住组织偏好：回复语言=中文”。", nil
		}
	}
	return body, nil
}
