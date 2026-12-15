package bots

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

type Chat struct {
	ID        string    `json:"id"`
	Title     string    `json:"title"`
	Main      bool      `json:"main"`
	UpdatedAt time.Time `json:"updated_at"`
	TaskID    string    `json:"task_id,omitempty"`
	Deleted   bool      `json:"bot_deleted,omitempty"`
}

func (catalog Catalog) AuthorizeUse(ctx context.Context, tx pgx.Tx, id string, send bool) error {
	enabled, err := catalog.Enabled(ctx, tx)
	if err != nil {
		return err
	}
	if !enabled {
		return ErrDisabled
	}
	var status, ask string
	err = tx.QueryRow(ctx, `SELECT CASE WHEN deleted_at IS NULL THEN status ELSE 'deleted' END,ask_policy FROM openfox.bots WHERE organization_id=$1 AND id=$2 FOR SHARE`, catalog.OrganizationID, id).Scan(&status, &ask)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrForbidden
	}
	if err != nil {
		return err
	}
	if ask == "members" {
		var allowed bool
		err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM openfox.bot_members WHERE organization_id=$1 AND bot_id=$2 AND member_id=$3)`, catalog.OrganizationID, id, catalog.UserID).Scan(&allowed)
		if err != nil {
			return err
		}
		if !allowed {
			return ErrForbidden
		}
	}
	if send && status != "active" {
		return ErrDisabled
	}
	return nil
}

func (catalog Catalog) Chats(ctx context.Context, tx pgx.Tx, id string) ([]Chat, error) {
	if err := catalog.AuthorizeUse(ctx, tx, id, false); err != nil {
		return nil, err
	}
	rows, err := tx.Query(ctx, `SELECT c.id::text,coalesce(c.title,''),c.bot_main,c.updated_at,coalesce(c.bot_task_id::text,''),b.deleted_at IS NOT NULL
       FROM openfox.conversations c JOIN openfox.bots b ON b.organization_id=c.organization_id AND b.id=c.bot_id
       WHERE c.organization_id=$1 AND c.bot_id=$2 AND c.owner_user_id=$3 AND c.bot_direct_chat_id IS NULL AND (c.bot_task_id IS NULL OR `+TaskGrantSQL+`) ORDER BY c.bot_main DESC,c.updated_at DESC,c.id`, catalog.OrganizationID, id, catalog.UserID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[Chat])
}

func (catalog Catalog) CreateChat(ctx context.Context, tx pgx.Tx, id, title string, main bool) (Chat, error) {
	var chat Chat
	if err := catalog.AuthorizeUse(ctx, tx, id, true); err != nil {
		return chat, err
	}
	title = strings.TrimSpace(title)
	if len([]rune(title)) > 120 {
		return chat, ErrInvalid
	}
	err := tx.QueryRow(ctx, `INSERT INTO openfox.conversations(organization_id,bot_id,owner_user_id,title,bot_main)
        VALUES($1,$2,$3,nullif($4,''),$5)
        ON CONFLICT (organization_id,bot_id,owner_user_id) WHERE bot_main DO NOTHING
        RETURNING id::text,coalesce(title,''),bot_main,updated_at`, catalog.OrganizationID, id, catalog.UserID, title, main).Scan(&chat.ID, &chat.Title, &chat.Main, &chat.UpdatedAt)
	if main && errors.Is(err, pgx.ErrNoRows) {
		err = tx.QueryRow(ctx, `SELECT id::text,coalesce(title,''),bot_main,updated_at FROM openfox.conversations
            WHERE organization_id=$1 AND bot_id=$2 AND owner_user_id=$3 AND bot_main`, catalog.OrganizationID, id, catalog.UserID).Scan(&chat.ID, &chat.Title, &chat.Main, &chat.UpdatedAt)
	}
	return chat, err
}
