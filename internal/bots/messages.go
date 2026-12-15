package bots

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"openfox/internal/conversations"
	"openfox/internal/membership"
)

type Message struct {
	ID        string    `json:"id"`
	Sequence  int64     `json:"seq"`
	Author    string    `json:"author_kind"`
	BotID     string    `json:"author_bot_id,omitempty"`
	Body      string    `json:"body"`
	CreatedAt time.Time `json:"created_at"`
}

type SendInput struct {
	Body     string `json:"body"`
	ClientID string `json:"client_message_id"`
	BotID    string `json:"bot_id,omitempty"`
}

func (catalog Catalog) CheckPrivateChat(ctx context.Context, tx pgx.Tx, botID, chatID string, send bool) error {
	if err := catalog.AuthorizeUse(ctx, tx, botID, send); err != nil {
		return err
	}
	var lifecycle string
	err := tx.QueryRow(ctx, `SELECT lifecycle FROM openfox.conversations c WHERE organization_id=$1 AND bot_id=$2 AND owner_user_id=$3 AND id=$4 AND bot_direct_chat_id IS NULL AND (bot_task_id IS NULL OR `+TaskGrantSQL+`) FOR UPDATE`, catalog.OrganizationID, botID, catalog.UserID, chatID).Scan(&lifecycle)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrForbidden
	}
	if err == nil && send && lifecycle != "OPEN" {
		return ErrDisabled
	}
	return err
}

func (catalog Catalog) Messages(ctx context.Context, tx pgx.Tx, botID, chatID string, after int64) ([]Message, error) {
	if after < 0 {
		return nil, ErrInvalid
	}
	if err := catalog.CheckPrivateChat(ctx, tx, botID, chatID, false); err != nil {
		return nil, err
	}
	rows, err := tx.Query(ctx, `SELECT id::text,seq,author_kind,coalesce(author_bot_id::text,''),body,created_at FROM openfox.messages WHERE organization_id=$1 AND conversation_id=$2 AND seq>$3 ORDER BY seq LIMIT 100`, catalog.OrganizationID, chatID, after)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[Message])
}

func (catalog Catalog) Send(ctx context.Context, tx pgx.Tx, botID, chatID string, input SendInput, memberMessage bool) (Message, error) {
	var message Message
	if strings.TrimSpace(input.Body) == "" || len(input.Body) > 65536 || !membership.ValidateUUID(input.ClientID) {
		return message, ErrInvalid
	}
	var preference Memory
	if memberMessage && (input.BotID == "" || input.BotID == botID) {
		preference, _ = PreferenceRequest(input.Body)
	}
	if preference != nil {
		// 在会话鉴权取得共享锁前锁住偏好所在的行，避免两个成员同时写入时升级锁。
		if _, err := tx.Exec(ctx, `SELECT id FROM openfox.bots WHERE organization_id=$1 AND id=$2 FOR NO KEY UPDATE`, catalog.OrganizationID, botID); err != nil {
			return message, err
		}
	}
	if err := catalog.CheckPrivateChat(ctx, tx, botID, chatID, true); err != nil {
		return message, err
	}
	target := botID
	if input.BotID != "" && input.BotID != botID {
		if !membership.ValidateUUID(input.BotID) {
			return message, ErrInvalid
		}
		if err := catalog.AuthorizeUse(ctx, tx, input.BotID, true); err != nil {
			return message, err
		}
		target = input.BotID
	}
	var previousTarget string
	err := tx.QueryRow(ctx, `SELECT m.id::text,m.seq,m.author_kind,m.body,m.created_at,coalesce(i.target_bot_id::text,'') FROM openfox.messages m LEFT JOIN openfox.conversation_inputs i ON i.organization_id=m.organization_id AND i.message_id=m.id WHERE m.organization_id=$1 AND m.conversation_id=$2 AND m.client_message_id=$3 AND m.author_user_id=$4`, catalog.OrganizationID, chatID, input.ClientID, catalog.UserID).Scan(&message.ID, &message.Sequence, &message.Author, &message.Body, &message.CreatedAt, &previousTarget)
	if err == nil {
		if message.Body != input.Body || previousTarget != target {
			return Message{}, ErrInvalid
		}
		return message, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return message, err
	}
	err = tx.QueryRow(ctx, `WITH seq AS (UPDATE openfox.conversations SET next_message_seq=next_message_seq+1,version=version+1,updated_at=clock_timestamp() WHERE organization_id=$1 AND id=$2 RETURNING next_message_seq-1 AS n)
        INSERT INTO openfox.messages(organization_id,conversation_id,seq,author_kind,author_user_id,body,client_message_id)
        SELECT $1,$2,n,'USER',$3,$4,$5 FROM seq RETURNING id::text,seq,author_kind,body,created_at`, catalog.OrganizationID, chatID, catalog.UserID, input.Body, input.ClientID).Scan(&message.ID, &message.Sequence, &message.Author, &message.Body, &message.CreatedAt)
	if err != nil {
		return message, err
	}
	if preference != nil {
		_, err = tx.Exec(ctx, `UPDATE openfox.bots SET memory=memory || $3::jsonb WHERE organization_id=$1 AND id=$2`, catalog.OrganizationID, botID, preference)
		if err != nil {
			return message, err
		}
	}
	err = conversations.EnqueueBotInput(ctx, tx, chatID, message.ID, message.Body, target)
	return message, err
}
