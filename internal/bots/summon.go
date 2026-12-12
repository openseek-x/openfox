package bots

import (
	"context"
	"errors"
	"github.com/jackc/pgx/v5"
	"openfox/internal/collaboration"
	"openfox/internal/conversations"
)

// TaskGrantSQL 校验关联任务仍可见且 Bot 仍有空间授权。调用者绑定 c、Bot 和触发者。
const TaskGrantSQL = `EXISTS (SELECT FROM openfox.tasks t
    JOIN openfox.spaces s ON s.organization_id=t.organization_id AND s.id=t.space_id
    JOIN openfox.bot_space_grants g ON g.organization_id=s.organization_id AND g.space_id=s.id
    JOIN openfox.organization_members om ON om.organization_id=t.organization_id AND om.status='ACTIVE'
    WHERE t.organization_id=c.organization_id AND t.id=c.bot_task_id AND t.deleted_at IS NULL
    AND s.status='ACTIVE' AND s.deleted_at IS NULL AND g.bot_id=c.bot_id AND om.user_id=c.owner_user_id
    AND ` + conversations.RecipientSpaceReadableSQL + `)`

func (catalog Catalog) Summon(ctx context.Context, tx pgx.Tx, botID, taskID, spaceID, body string) (Chat, error) {
	if err := catalog.AuthorizeUse(ctx, tx, botID, true); err != nil {
		return Chat{}, err
	}
	var title string
	err := tx.QueryRow(ctx, `SELECT s.prefix || '-' || t.sequence FROM openfox.tasks t
        JOIN openfox.spaces s ON s.organization_id=t.organization_id AND s.id=t.space_id
        JOIN openfox.bot_space_grants g ON g.organization_id=s.organization_id AND g.space_id=s.id
        JOIN openfox.organization_members om ON om.organization_id=s.organization_id AND om.user_id=$5 AND om.status='ACTIVE'
        WHERE t.organization_id=$1 AND t.id=$2 AND s.id=$3 AND g.bot_id=$4 AND t.deleted_at IS NULL
        AND s.status='ACTIVE' AND s.deleted_at IS NULL AND `+conversations.RecipientSpaceReadableSQL+` FOR SHARE OF g,t,s,om`,
		catalog.OrganizationID, taskID, spaceID, botID, catalog.UserID).Scan(&title)
	if errors.Is(err, pgx.ErrNoRows) {
		return Chat{}, ErrForbidden
	}
	if err != nil {
		return Chat{}, err
	}
	var chat Chat
	err = tx.QueryRow(ctx, `INSERT INTO openfox.conversations(organization_id,bot_id,bot_task_id,owner_user_id,title)
        VALUES($1,$2,$3,$4,$5) RETURNING id::text,title,bot_main,updated_at`, catalog.OrganizationID, botID, taskID, catalog.UserID, title).Scan(&chat.ID, &chat.Title, &chat.Main, &chat.UpdatedAt)
	if err != nil {
		return Chat{}, err
	}
	msgID, err := collaboration.NewID()
	if err != nil {
		return Chat{}, err
	}
	if body == "" {
		body = "请协助处理任务 " + title
	}
	_, err = catalog.Send(ctx, tx, botID, chat.ID, SendInput{Body: body, ClientID: msgID}, false)
	chat.TaskID = taskID
	return chat, err
}
