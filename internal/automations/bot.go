package automations

import (
	"cmp"
	"context"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"openfox/internal/bots"
	"openfox/internal/collaboration"
	"openfox/internal/conversations"
	"openfox/internal/membership"
)

type BotAutomation struct {
	ID       string        `json:"id"`
	SpaceID  string        `json:"space_id,omitempty"`
	Title    string        `json:"title"`
	Prompt   string        `json:"prompt"`
	Enabled  bool          `json:"enabled"`
	Target   string        `json:"result_target"`
	ChatID   string        `json:"conversation_id,omitempty"`
	Kind     string        `json:"kind"`
	Config   TriggerConfig `json:"config"`
	Deadline *time.Time    `json:"deadline,omitempty"`
}

const botAutomationFields = `SELECT a.id::text,coalesce(a.bot_space_id::text,''),a.title,a.prompt,a.enabled AND t.enabled,a.result_target,coalesce(a.result_chat_id::text,''),t.kind,t.config,CASE WHEN t.kind='once' THEN (t.config->>'deadline')::timestamptz END FROM openfox.automations a JOIN openfox.automation_triggers t ON t.organization_id=a.organization_id AND t.automation_id=a.id
 WHERE a.organization_id=$1 AND a.assignee_kind='BOT' AND a.assignee_id=$2 AND a.created_by=$3`

func ListBot(ctx context.Context, tx pgx.Tx, c bots.Catalog, id string) ([]BotAutomation, error) {
	rows, err := tx.Query(ctx, botAutomationFields+` ORDER BY a.created_at,a.id`, c.OrganizationID, id, c.UserID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[BotAutomation])
}

// 事件匹配和实际执行都要检查创建者与 Bot 对来源空间的读权。
// $1 是来源空间，a 为自动化的组织、Bot 与创建者。
const botSpaceReadSQL = `SELECT FROM openfox.bot_space_grants g JOIN openfox.spaces s ON s.organization_id=g.organization_id AND s.id=g.space_id AND s.deleted_at IS NULL AND s.status='ACTIVE'
 JOIN openfox.organization_members om ON om.organization_id=g.organization_id AND om.user_id=a.created_by AND om.status='ACTIVE'
 WHERE g.organization_id=a.organization_id AND g.bot_id=a.assignee_id AND s.id=$1 AND ` + conversations.RecipientSpaceReadableSQL

func botSpaceAllowed(ctx context.Context, tx pgx.Tx, c bots.Catalog, bot, space string) error {
	if space == "" {
		return nil
	}
	var allowed bool
	err := tx.QueryRow(ctx, `SELECT EXISTS(`+botSpaceReadSQL+`) FROM (VALUES ($2::uuid,$3::uuid,$4::uuid)) a(organization_id,assignee_id,created_by)`, space, c.OrganizationID, bot, c.UserID).Scan(&allowed)
	if err == nil && !allowed {
		return bots.ErrForbidden
	}
	return err
}

// 校验指定对话仍允许创建者发言。返回 true 表示成员自己的 Bot 对话。
func botDestination(ctx context.Context, tx pgx.Tx, c bots.Catalog, bot, chat string) (bool, error) {
	var private bool
	err := tx.QueryRow(ctx, `SELECT bot_id IS NOT NULL FROM openfox.conversations WHERE organization_id=$1 AND id=$2`, c.OrganizationID, chat).Scan(&private)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, bots.ErrForbidden
	}
	if err != nil {
		return false, err
	}
	if private {
		return true, c.CheckPrivateChat(ctx, tx, bot, chat, true)
	}
	_, err = (conversations.Service{}).AuthorizeInvocation(ctx, tx, c.OrganizationID, chat, c.UserID)
	if errors.Is(err, conversations.ErrForbidden) || errors.Is(err, conversations.ErrNotFound) {
		return false, bots.ErrForbidden
	}
	return false, err
}

func (s Service) CreateBot(ctx context.Context, tx pgx.Tx, c bots.Catalog, bot string, in BotAutomation) (string, error) {
	if err := c.AuthorizeUse(ctx, tx, bot, true); err != nil {
		return "", err
	}
	if err := botSpaceAllowed(ctx, tx, c, bot, in.SpaceID); err != nil {
		return "", err
	}
	if strings.TrimSpace(in.Title) == "" || len([]rune(in.Title)) > maxTitleRunes || strings.TrimSpace(in.Prompt) == "" || len([]rune(in.Prompt)) > maxPromptRunes {
		return "", bots.ErrInvalid
	}
	if in.Target == "conversation" {
		if !membership.ValidateUUID(in.ChatID) {
			return "", bots.ErrInvalid
		}
		if _, err := botDestination(ctx, tx, c, bot, in.ChatID); err != nil {
			return "", err
		}
	} else if (in.Target != "main" && in.Target != "new") || in.ChatID != "" {
		return "", bots.ErrInvalid
	}
	var next *time.Time
	var config any = in.Config
	switch in.Kind {
	case "once":
		if in.Deadline == nil || !in.Deadline.After(s.now()) || in.Config.Schedule != nil || in.Config.Contains != "" || len(in.Config.Filters) > 0 || len(in.Config.StatusIDs) > 0 {
			return "", bots.ErrInvalid
		}
		next = in.Deadline
		config = map[string]any{"deadline": next}
	case "schedule", "comment", "task_status":
		if in.Deadline != nil || validateTrigger(TriggerInput{Kind: in.Kind, Config: in.Config}) != nil {
			return "", bots.ErrInvalid
		}
		if in.Kind == "schedule" {
			v, err := NextRunAfter(*in.Config.Schedule, s.now())
			if err != nil {
				return "", err
			}
			next = &v
		}
	default:
		return "", bots.ErrInvalid
	}
	var id string
	err := tx.QueryRow(ctx, `INSERT INTO openfox.automations(organization_id,assignee_kind,assignee_id,created_by,bot_space_id,title,prompt,enabled,result_target,result_chat_id)
    VALUES($1,'BOT',$2,$3,nullif($4,'')::uuid,$5,$6,$7,$8,nullif($9,'')::uuid) RETURNING id::text`, c.OrganizationID, bot, c.UserID, in.SpaceID, in.Title, in.Prompt, in.Enabled, in.Target, in.ChatID).Scan(&id)
	if err != nil {
		return "", err
	}
	_, err = tx.Exec(ctx, `INSERT INTO openfox.automation_triggers(organization_id,automation_id,space_id,kind,config,next_run_at) VALUES($1,$2,nullif($3,'')::uuid,$4,$5,$6)`, c.OrganizationID, id, in.SpaceID, in.Kind, config, next)
	return id, err
}

func openBotAutomationChat(ctx context.Context, tx pgx.Tx, org string, a runSubject, src Source) (string, string, error) {
	var chatID, msgID string
	err := pgx.BeginFunc(ctx, tx, func(sp pgx.Tx) error {
		c, err := bots.Open(ctx, sp, org, a.CreatedBy)
		if errors.Is(err, bots.ErrForbidden) {
			return errCreatorInactive
		}
		if err != nil {
			return err
		}
		// 空间规则仅接受同空间的事件，无空间规则使用实际的事件来源。
		if a.SpaceID != "" && src.SpaceID != "" && a.SpaceID != src.SpaceID {
			return collaboration.NewRuleError(http.StatusConflict, "BOT_SOURCE_MISMATCH", "触发来源与规则指定的空间不一致")
		}
		sourceSpace := cmp.Or(src.SpaceID, a.SpaceID)
		if err = botSpaceAllowed(ctx, sp, c, a.AssigneeID, sourceSpace); errors.Is(err, bots.ErrForbidden) {
			// 仅在交集校验失败时区分创建者和 Bot 的来源空间读权，不改变触发条件。
			if check := checkNotifyUsers(ctx, sp, sourceSpace, []string{a.CreatedBy}); errors.Is(check, ErrNotifyInvalid) {
				return errCreatorNoSpaceAccess
			} else if check != nil {
				return check
			}
			return collaboration.NewRuleError(http.StatusConflict, "BOT_NO_SPACE_ACCESS", "Bot 无权访问来源空间")
		} else if err != nil {
			return err
		}
		if err = c.AuthorizeUse(ctx, sp, a.AssigneeID, true); errors.Is(err, bots.ErrForbidden) {
			return collaboration.NewRuleError(http.StatusConflict, "CREATOR_NO_BOT_ACCESS", "创建者无权使用该 Bot")
		} else if errors.Is(err, bots.ErrDisabled) {
			return collaboration.NewRuleError(http.StatusConflict, "BOT_DISABLED", "Bot 已停用或组织已关闭 Bot 功能")
		} else if err != nil {
			return err
		}
		if a.Target == "conversation" {
			chatID = a.ChatID
			private, err := botDestination(ctx, sp, c, a.AssigneeID, chatID)
			if err != nil {
				return err
			}
			if !private {
				if sourceSpace != "" {
					allowed, err := c.CanPostAutomation(ctx, sp, a.AssigneeID, chatID, sourceSpace)
					if err != nil {
						return err
					}
					if !allowed {
						return collaboration.NewRuleError(http.StatusConflict, "BOT_RECIPIENT_NO_SPACE_ACCESS", "共享对话中有收件人无权访问来源空间")
					}
				}
				actor, err := runActor(ctx, sp, a.CreatedBy, nil)
				if err != nil {
					return err
				}
				msgID, err = newUUID()
				if err != nil {
					return err
				}
				_, err = (conversations.Service{}).PostMessage(ctx, sp, org, chatID, actor, conversations.MessageInput{ID: msgID, ClientMessageID: msgID, Body: a.Prompt, Mentions: []conversations.Mention{{BotID: a.AssigneeID}}})
				return err
			}
		} else {
			chat, err := c.CreateChat(ctx, sp, a.AssigneeID, a.Title, a.Target == "main")
			if err != nil {
				return err
			}
			chatID = chat.ID
		}
		key, err := newUUID()
		if err != nil {
			return err
		}
		// 消息本身只包含创建者保存的指令。任务数据通过运行侧的资源读取及回投鉴权获取。
		msg, err := c.Send(ctx, sp, a.AssigneeID, chatID, bots.SendInput{Body: a.Prompt, ClientID: key}, false)
		if err != nil {
			return err
		}
		msgID = msg.ID
		return nil
	})
	if errors.Is(err, bots.ErrForbidden) || errors.Is(err, bots.ErrDisabled) {
		err = collaboration.NewRuleError(http.StatusConflict, "BOT_DESTINATION_UNAVAILABLE", "目标对话不可用或创建者无权发送消息")
	}
	return chatID, msgID, err
}

func BotRuns(ctx context.Context, tx pgx.Tx, c bots.Catalog, botID, automationID string) ([]Run, error) {
	var owned bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT FROM openfox.automations WHERE organization_id=$1 AND id=$2 AND assignee_kind='BOT' AND assignee_id=$3 AND created_by=$4)`, c.OrganizationID, automationID, botID, c.UserID).Scan(&owned); err != nil {
		return nil, err
	}
	if !owned {
		return nil, ErrNotFound
	}
	items, err := queryRuns(ctx, tx, `AND ar.automation_id=$1::uuid`, 100, automationID)
	if err != nil {
		return nil, err
	}
	out := make([]Run, 0, len(items))
	for _, item := range items {
		out = append(out, item.Run)
	}
	return out, nil
}
