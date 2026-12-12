package bots

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/jackc/pgx/v5"
	"openfox/internal/conversations"
	"openfox/internal/directchat"
	"openfox/internal/membership"
	"time"
)

type Run struct {
	ID             string          `json:"id"`
	ActorID        string          `json:"actor_id"`
	ConversationID string          `json:"conversation_id"`
	Entry          string          `json:"entry"`
	State          string          `json:"state"`
	WaitReason     string          `json:"wait_reason"`
	CreatedAt      time.Time       `json:"created_at"`
	StartedAt      *time.Time      `json:"started_at"`
	FinishedAt     *time.Time      `json:"finished_at"`
	Access         json.RawMessage `json:"access"`
}
type RunFilter struct {
	ID, Actor, Space, Entry string
	From, Until             *time.Time
}

type RunConversation struct {
	Kind  string `json:"kind"`
	ID    string `json:"id"`
	BotID string `json:"bot_id,omitempty"`
}

type RunDetail struct {
	Run
	Conversation *RunConversation `json:"conversation,omitempty"`
}

func (catalog Catalog) RunDetail(ctx context.Context, tx pgx.Tx, run Run, actor conversations.Actor) (RunDetail, error) {
	detail := RunDetail{Run: run}
	var botID, directID string
	err := tx.QueryRow(ctx, `SELECT coalesce(bot_id::text,''), coalesce(bot_direct_chat_id::text,'')
		FROM openfox.conversations WHERE organization_id=$1 AND id=$2`, catalog.OrganizationID, run.ConversationID).Scan(&botID, &directID)
	if errors.Is(err, pgx.ErrNoRows) {
		return detail, nil
	}
	if err != nil {
		return detail, err
	}
	target := RunConversation{ID: run.ConversationID}
	switch {
	case directID != "":
		target.Kind, target.ID = "direct", directID
		err = directchat.Authorize(ctx, tx, directID, false)
	case botID != "":
		target.Kind, target.BotID = "bot", botID
		err = catalog.CheckPrivateChat(ctx, tx, botID, target.ID, false)
	default:
		target.Kind = "space"
		_, err = (conversations.Service{}).Get(ctx, tx, catalog.OrganizationID, target.ID, actor)
	}
	if errors.Is(err, ErrForbidden) || errors.Is(err, ErrDisabled) || errors.Is(err, conversations.ErrNotFound) || errors.Is(err, conversations.ErrForbidden) {
		return detail, nil
	}
	if err == nil {
		detail.Conversation = &target
	}
	return detail, err
}

func (catalog Catalog) Runs(ctx context.Context, tx pgx.Tx, botID string, filter RunFilter) ([]Run, error) {
	for _, id := range []string{filter.ID, filter.Actor, filter.Space} {
		if id != "" && !membership.ValidateUUID(id) {
			return nil, ErrInvalid
		}
	}
	if filter.Entry != "" && filter.Entry != "dm" && filter.Entry != "mention" && filter.Entry != "summon" && filter.Entry != "automation" {
		return nil, ErrInvalid
	}
	rows, err := tx.Query(ctx, `SELECT r.id::text,r.actor_id::text,r.conversation_id::text,r.bot_entry,r.state,r.wait_reason,r.created_at,r.started_at,r.finished_at,
 CASE WHEN $5='' THEN '[]'::jsonb ELSE COALESCE((SELECT jsonb_agg(jsonb_build_object('space_id',e.space_id,'action',e.action,'object_kind',e.object_kind,'object_id',e.object_id,'created_at',e.created_at) ORDER BY e.created_at,e.id)
 FROM openfox.bot_access_events e WHERE e.organization_id=r.organization_id AND e.run_id=r.id),'[]'::jsonb) END
 FROM openfox.runs r WHERE r.organization_id=$1 AND r.bot_id=$2 AND ($3 OR r.actor_id=$4)
 AND ($5='' OR r.id=nullif($5,'')::uuid) AND ($6='' OR r.actor_id=nullif($6,'')::uuid)
 AND ($7='' OR r.space_id=nullif($7,'')::uuid OR EXISTS(SELECT FROM openfox.bot_access_events e WHERE e.organization_id=r.organization_id AND e.run_id=r.id AND e.space_id=nullif($7,'')::uuid))
 AND ($8='' OR r.bot_entry=$8) AND ($9::timestamptz IS NULL OR r.created_at >= $9) AND ($10::timestamptz IS NULL OR r.created_at < $10)
 ORDER BY r.created_at DESC,r.id LIMIT 100`, catalog.OrganizationID, botID, catalog.Admin, catalog.UserID, filter.ID, filter.Actor, filter.Space, filter.Entry, filter.From, filter.Until)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[Run])
}
