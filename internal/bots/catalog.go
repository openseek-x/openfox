package bots

import (
	"context"
	"encoding/json"
	"errors"
	"openfox/internal/runtimepolicy"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

var (
	ErrInvalid      = errors.New("invalid bot input")
	ErrForbidden    = errors.New("bot access denied")
	ErrOwnerInvalid = errors.New("bot owner must be an active organization administrator")
	ErrDisabled     = errors.New("bots are disabled")
)

type Bot struct {
	WriteConfirm  bool            `json:"write_confirm" db:"write_confirm"`
	ID            string          `json:"id" db:"id"`
	Name          string          `json:"name" db:"name"`
	Avatar        string          `json:"avatar" db:"avatar"`
	Description   string          `json:"description" db:"description"`
	Instructions  string          `json:"instructions" db:"instructions"`
	OwnerID       string          `json:"owner_id" db:"owner_id"`
	AskPolicy     string          `json:"ask_policy" db:"ask_policy"`
	Status        string          `json:"status" db:"status"`
	DeviceID      string          `json:"device_id,omitempty" db:"device_id"`
	Runtime       string          `json:"runtime" db:"runtime"`
	ModelConfig   json.RawMessage `json:"model_config,omitempty" db:"model_config"`
	GrantCount    int             `json:"grant_count" db:"grant_count"`
	HasSpaceGrant bool            `json:"has_space_grant" db:"has_space_grant"`
	LastRun       *time.Time      `json:"last_run_at,omitempty" db:"last_run_at"`
	Running       bool            `json:"running" db:"running"`
	UpdatedAt     time.Time       `json:"updated_at" db:"updated_at"`
}

type Patch struct {
	WriteConfirm *bool           `json:"write_confirm"`
	Name         *string         `json:"name"`
	Avatar       *string         `json:"avatar"`
	Description  *string         `json:"description"`
	Instructions *string         `json:"instructions"`
	OwnerID      *string         `json:"owner_id"`
	Status       *string         `json:"status"`
	DeviceID     *string         `json:"device_id"`
	Runtime      *string         `json:"runtime"`
	ModelConfig  json.RawMessage `json:"model_config"`
}

type MemberSelection struct {
	AskPolicy string   `json:"ask_policy"`
	MemberIDs []string `json:"member_ids"`
}

type CreateInput struct {
	Patch
	MemberSelection
}

type Catalog struct {
	OrganizationID string
	UserID         string
	Admin          bool
}

func Open(ctx context.Context, tx pgx.Tx, orgID, userID string) (Catalog, error) {
	catalog := Catalog{OrganizationID: orgID, UserID: userID}
	err := tx.QueryRow(ctx, `SELECT role IN ('OWNER','ADMIN') FROM openfox.organization_members
        WHERE organization_id=$1 AND user_id=$2 AND status='ACTIVE' FOR SHARE`, orgID, userID).Scan(&catalog.Admin)
	if errors.Is(err, pgx.ErrNoRows) {
		return catalog, ErrForbidden
	}
	return catalog, err
}

func (catalog Catalog) Enabled(ctx context.Context, tx pgx.Tx) (bool, error) {
	var enabled bool
	err := tx.QueryRow(ctx, `SELECT bots_enabled FROM openfox.organizations WHERE id=$1 FOR SHARE`, catalog.OrganizationID).Scan(&enabled)
	return enabled, err
}

func (catalog Catalog) SetEnabled(ctx context.Context, tx pgx.Tx, enabled bool) error {
	if !catalog.Admin {
		return ErrForbidden
	}
	_, err := tx.Exec(ctx, `UPDATE openfox.organizations SET bots_enabled=$2 WHERE id=$1`, catalog.OrganizationID, enabled)
	return err
}

func (catalog Catalog) List(ctx context.Context, tx pgx.Tx, botID, spaceID string) ([]Bot, error) {
	rows, err := tx.Query(ctx, `SELECT b.id::text,b.name,b.avatar,b.description,
        CASE WHEN $3 THEN b.instructions ELSE split_part(b.instructions,E'\n',1) END AS instructions,
        b.owner_id::text,b.ask_policy,b.status,b.write_confirm,
        CASE WHEN $3 THEN coalesce(b.device_id::text,'') ELSE '' END AS device_id,
        CASE WHEN $3 THEN b.runtime ELSE '' END AS runtime,
        CASE WHEN $3 THEN b.model_config ELSE NULL END AS model_config,
        (SELECT count(*) FROM openfox.bot_space_grants g WHERE g.organization_id=b.organization_id AND g.bot_id=b.id) AS grant_count,
        EXISTS(SELECT 1 FROM openfox.bot_space_grants g WHERE g.organization_id=b.organization_id AND g.bot_id=b.id AND g.space_id=nullif($5,'')::uuid) AS has_space_grant,
        recent.last_run_at,coalesce(recent.running,false) AS running,b.updated_at FROM openfox.bots b
        LEFT JOIN LATERAL (SELECT max(r.created_at) AS last_run_at,bool_or(r.state IN ('PREPARING','RUNNING','CANCEL_REQUESTED')) AS running
          FROM openfox.runs r WHERE r.organization_id=b.organization_id AND r.bot_id=b.id AND ($3 OR r.actor_id=$2)) recent ON true
        JOIN openfox.organizations o ON b.organization_id=o.id AND o.bots_enabled
        WHERE b.organization_id=$1 AND b.deleted_at IS NULL AND ($4='' OR b.id=nullif($4,'')::uuid)
        AND ($3 OR (b.status='active' AND (b.ask_policy='all' OR EXISTS (
            SELECT 1 FROM openfox.bot_members m WHERE m.organization_id=b.organization_id AND m.bot_id=b.id AND m.member_id=$2))))
        ORDER BY b.status,lower(b.name),b.id`, catalog.OrganizationID, catalog.UserID, catalog.Admin, botID, spaceID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByName[Bot])
}

// RestrictedOwner 只为同组织启用的名单受限 Bot 提供联系人的显示名。
func (catalog Catalog) RestrictedOwner(ctx context.Context, tx pgx.Tx, id string) (string, error) {
	var name string
	err := tx.QueryRow(ctx, `SELECT coalesce(nullif(btrim(u.full_name),''),u.email)
 FROM openfox.bots b JOIN openfox.organizations o ON o.id=b.organization_id AND o.bots_enabled
 JOIN openfox.organization_members owner ON owner.organization_id=b.organization_id AND owner.user_id=b.owner_id AND owner.status='ACTIVE'
 JOIN openfox.users u ON u.id=owner.user_id
 WHERE b.organization_id=$1 AND b.id=$2 AND b.deleted_at IS NULL AND b.status='active' AND b.ask_policy='members'
 AND NOT EXISTS(SELECT 1 FROM openfox.bot_members m WHERE m.organization_id=b.organization_id AND m.bot_id=b.id AND m.member_id=$3)`,
		catalog.OrganizationID, id, catalog.UserID).Scan(&name)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", nil
	}
	return name, err
}

func (catalog Catalog) lockBot(ctx context.Context, tx pgx.Tx, id string) error {
	if !catalog.Admin {
		return ErrForbidden
	}
	var exists bool
	return tx.QueryRow(ctx, `SELECT true FROM openfox.bots WHERE organization_id=$1 AND id=$2 AND deleted_at IS NULL FOR UPDATE`, catalog.OrganizationID, id).Scan(&exists)
}

func (patch *Patch) validate() error {
	if patch.Name != nil {
		name := strings.TrimSpace(*patch.Name)
		if name == "" || utf8.RuneCountInString(name) > 40 {
			return ErrInvalid
		}
		patch.Name = &name
	}
	if patch.Status != nil && *patch.Status != "active" && *patch.Status != "disabled" {
		return ErrInvalid
	}
	if patch.ModelConfig != nil {
		var fields map[string]json.RawMessage
		if err := json.Unmarshal(patch.ModelConfig, &fields); err != nil || fields == nil {
			return ErrInvalid
		}
		if raw, present := fields["model"]; present {
			var model string
			if json.Unmarshal(raw, &model) != nil || !runtimepolicy.ValidModel(model) {
				return ErrInvalid
			}
		}
	}
	return nil
}

func (catalog Catalog) checkOwner(ctx context.Context, tx pgx.Tx, ownerID string) error {
	var allowed bool
	err := tx.QueryRow(ctx, `SELECT role IN ('OWNER','ADMIN') FROM openfox.organization_members WHERE organization_id=$1 AND user_id=$2 AND status='ACTIVE' FOR SHARE`, catalog.OrganizationID, ownerID).Scan(&allowed)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && !allowed) {
		return ErrOwnerInvalid
	}
	return err
}

func (catalog Catalog) Create(ctx context.Context, tx pgx.Tx, input CreateInput) (string, error) {
	if !catalog.Admin {
		return "", ErrForbidden
	}
	if err := input.validate(); err != nil || input.Name == nil {
		return "", ErrInvalid
	}
	ownerID := catalog.UserID
	if input.OwnerID != nil {
		ownerID = *input.OwnerID
	}
	if err := catalog.checkOwner(ctx, tx, ownerID); err != nil {
		return "", err
	}
	var id string
	err := tx.QueryRow(ctx, `INSERT INTO openfox.bots (organization_id,name,avatar,description,instructions,owner_id,created_by,device_id,runtime,model_config,status,write_confirm)
       VALUES ($1,$2,coalesce($3,''),coalesce($4,''),coalesce($5,''),$6,$7,nullif($8,'')::uuid,coalesce($9,''),coalesce($10::jsonb,'{}'),coalesce($11,'active'),coalesce($12,true)) RETURNING id::text`,
		catalog.OrganizationID, *input.Name, input.Avatar, input.Description, input.Instructions, ownerID, catalog.UserID, input.DeviceID, input.Runtime, input.ModelConfig, input.Status, input.WriteConfirm).Scan(&id)
	if err != nil {
		return "", err
	}
	if input.AskPolicy == "" {
		input.AskPolicy = "all"
	}
	return id, catalog.SetMembers(ctx, tx, id, input.MemberSelection)
}

func (catalog Catalog) Update(ctx context.Context, tx pgx.Tx, id string, patch Patch) error {
	if err := catalog.lockBot(ctx, tx, id); err != nil {
		return err
	}
	if err := patch.validate(); err != nil {
		return err
	}
	if patch.OwnerID != nil {
		if err := catalog.checkOwner(ctx, tx, *patch.OwnerID); err != nil {
			return err
		}
	}
	_, err := tx.Exec(ctx, `UPDATE openfox.bots SET name=coalesce($3,name),avatar=coalesce($4,avatar),
      description=coalesce($5,description),instructions=coalesce($6,instructions),owner_id=coalesce($7::uuid,owner_id),
      device_id=CASE WHEN $8::text IS NULL THEN device_id ELSE nullif($8,'')::uuid END,runtime=coalesce($9,runtime),
      model_config=coalesce($10::jsonb,model_config),status=coalesce($11,status),write_confirm=coalesce($12,write_confirm),updated_at=clock_timestamp() WHERE organization_id=$1 AND id=$2`,
		catalog.OrganizationID, id, patch.Name, patch.Avatar, patch.Description, patch.Instructions, patch.OwnerID, patch.DeviceID, patch.Runtime, patch.ModelConfig, patch.Status, patch.WriteConfirm)
	return err
}

func (catalog Catalog) Delete(ctx context.Context, tx pgx.Tx, id, name string) error {
	if err := catalog.lockBot(ctx, tx, id); err != nil {
		return err
	}
	tag, err := tx.Exec(ctx, `UPDATE openfox.bots SET deleted_at=clock_timestamp(),updated_at=clock_timestamp() WHERE organization_id=$1 AND id=$2 AND name=$3`, catalog.OrganizationID, id, name)
	if err == nil && tag.RowsAffected() == 0 {
		return ErrInvalid
	}
	return err
}

func (catalog Catalog) SetMembers(ctx context.Context, tx pgx.Tx, id string, selection MemberSelection) error {
	if err := catalog.lockBot(ctx, tx, id); err != nil {
		return err
	}
	if selection.AskPolicy != "members" && selection.AskPolicy != "all" || selection.AskPolicy == "all" && len(selection.MemberIDs) > 0 {
		return ErrInvalid
	}
	if _, err := tx.Exec(ctx, `DELETE FROM openfox.bot_members WHERE organization_id=$1 AND bot_id=$2`, catalog.OrganizationID, id); err != nil {
		return err
	}
	tag, err := tx.Exec(ctx, `INSERT INTO openfox.bot_members SELECT organization_id,$2,user_id FROM openfox.organization_members WHERE organization_id=$1 AND status='ACTIVE' AND user_id=ANY($3::text[]::uuid[])`, catalog.OrganizationID, id, selection.MemberIDs)
	if err != nil {
		return err
	}
	if tag.RowsAffected() != int64(len(selection.MemberIDs)) {
		return ErrInvalid
	}
	_, err = tx.Exec(ctx, `UPDATE openfox.bots SET ask_policy=$3,updated_at=clock_timestamp() WHERE organization_id=$1 AND id=$2`, catalog.OrganizationID, id, selection.AskPolicy)
	return err
}

type Grant struct {
	SpaceID    string `json:"space_id"`
	Permission string `json:"permission"`
}

func (catalog Catalog) Members(ctx context.Context, tx pgx.Tx, id string) (MemberSelection, error) {
	var selection MemberSelection
	if !catalog.Admin {
		return selection, ErrForbidden
	}
	err := tx.QueryRow(ctx, `SELECT ask_policy,ARRAY(SELECT member_id::text FROM openfox.bot_members WHERE organization_id=$1 AND bot_id=$2 ORDER BY member_id)
        FROM openfox.bots WHERE organization_id=$1 AND id=$2 AND deleted_at IS NULL`, catalog.OrganizationID, id).Scan(&selection.AskPolicy, &selection.MemberIDs)
	return selection, err
}

func (catalog Catalog) Grants(ctx context.Context, tx pgx.Tx, id string) ([]Grant, error) {
	if err := catalog.lockBot(ctx, tx, id); err != nil {
		return nil, err
	}
	rows, err := tx.Query(ctx, `SELECT space_id::text,permission FROM openfox.bot_space_grants WHERE organization_id=$1 AND bot_id=$2 ORDER BY space_id`, catalog.OrganizationID, id)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[Grant])
}

func (catalog Catalog) SetGrant(ctx context.Context, tx pgx.Tx, id, spaceID, permission string) (string, error) {
	if err := catalog.lockBot(ctx, tx, id); err != nil {
		return "", err
	}
	if permission != "read" && permission != "write" && permission != "none" {
		return "", ErrInvalid
	}
	var old string
	err := tx.QueryRow(ctx, `SELECT permission FROM openfox.bot_space_grants WHERE organization_id=$1 AND bot_id=$2 AND space_id=$3`, catalog.OrganizationID, id, spaceID).Scan(&old)
	if errors.Is(err, pgx.ErrNoRows) {
		old = "none"
	} else if err != nil {
		return "", err
	}
	if permission == "none" {
		_, err = tx.Exec(ctx, `DELETE FROM openfox.bot_space_grants WHERE organization_id=$1 AND bot_id=$2 AND space_id=$3`, catalog.OrganizationID, id, spaceID)
	} else {
		_, err = tx.Exec(ctx, `INSERT INTO openfox.bot_space_grants(organization_id,bot_id,space_id,permission,granted_by) VALUES($1,$2,$3,$4,$5)
          ON CONFLICT (organization_id,bot_id,space_id) DO UPDATE SET permission=excluded.permission,granted_by=excluded.granted_by,updated_at=clock_timestamp()`, catalog.OrganizationID, id, spaceID, permission, catalog.UserID)
	}
	return old, err
}
