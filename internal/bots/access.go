package bots

import (
	"context"

	"github.com/jackc/pgx/v5"
	"openfox/internal/conversations"
	"openfox/internal/membership"
)

const AccessDenied = "我无法访问这部分信息"

func AudienceCanRead(ctx context.Context, tx pgx.Tx, runID, spaceID string) (bool, error) {
	var allowed bool
	err := tx.QueryRow(ctx, `WITH target AS (
        SELECT c.organization_id,c.id,c.owner_user_id,c.visibility,c.bot_direct_chat_id,r.actor_id,r.bot_id
        FROM openfox.runs r JOIN openfox.conversations c ON c.organization_id=r.organization_id AND c.id=r.conversation_id
        WHERE r.organization_id=openfox_private.current_organization_id() AND r.id=$1
    ), readers AS (
        SELECT actor_id AS user_id FROM target
        UNION SELECT owner_user_id FROM target
        UNION SELECT cm.user_id FROM target t JOIN openfox.conversation_members cm
        ON cm.organization_id=t.organization_id AND cm.conversation_id=t.id WHERE t.visibility='SHARED'
        UNION SELECT openfox_private.bot_direct_peer($1) FROM target WHERE bot_direct_chat_id IS NOT NULL
    )
    SELECT EXISTS(SELECT FROM target t JOIN openfox.bot_space_grants g ON g.organization_id=t.organization_id AND g.bot_id=t.bot_id
        JOIN openfox.spaces s ON s.organization_id=g.organization_id AND s.id=g.space_id AND s.deleted_at IS NULL
        WHERE g.space_id=$2 AND NOT EXISTS(
            SELECT FROM readers who WHERE NOT EXISTS(SELECT FROM openfox.organization_members om
            WHERE om.organization_id=s.organization_id AND om.user_id=who.user_id AND om.status='ACTIVE'
              AND `+conversations.RecipientSpaceReadableSQL+`)))`, runID, spaceID).Scan(&allowed)
	return allowed, err
}

func RecordAccess(ctx context.Context, tx pgx.Tx, runID, spaceID, action, kind, objectID string) error {
	if !membership.ValidateUUID(spaceID) {
		spaceID = ""
	}
	if !membership.ValidateUUID(objectID) {
		objectID = ""
	}
	_, err := tx.Exec(ctx, `INSERT INTO openfox.bot_access_events(organization_id,run_id,space_id,action,object_kind,object_id)
 VALUES(openfox_private.current_organization_id(),$1,(SELECT id FROM openfox.spaces WHERE organization_id=openfox_private.current_organization_id() AND id=nullif($2,'')::uuid),$3,$4,nullif($5,'')::uuid)`, runID, spaceID, action, kind, objectID)
	return err
}
