package dispatch

import (
	"context"
	"encoding/json"
	"strings"

	"github.com/jackc/pgx/v5"

	"openfox/internal/conversations"
	"openfox/internal/membership"
)

const maxRunActionReceipts = 32

// RunActionReceipt 描述一次由 Run 执行令牌触发、经服务端真实写入成功的操作回执。
type RunActionReceipt struct {
	Action       string
	ResourceType string
	SpaceID      string
	ResourceID   string
	Identifier   string
	Name         string
	Meta         map[string]string
}

// RecordRunActionReceipt 在调用方的组织租户事务内记录一条服务端可信的操作回执。
// 单次 Run 最多保留 maxRunActionReceipts 条，避免批量脚本撑爆对话卡片。
func RecordRunActionReceipt(ctx context.Context, tx pgx.Tx, runID string, receipt RunActionReceipt) error {
	if !membership.ValidateUUID(runID) || !membership.ValidateUUID(receipt.ResourceID) {
		return nil
	}
	action := strings.TrimSpace(receipt.Action)
	resourceType := strings.TrimSpace(receipt.ResourceType)
	if action == "" || resourceType == "" {
		return nil
	}
	var spaceID any
	if membership.ValidateUUID(receipt.SpaceID) {
		spaceID = receipt.SpaceID
	}
	meta := receipt.Meta
	if meta == nil {
		meta = map[string]string{}
	}
	encodedMeta, err := json.Marshal(meta)
	if err != nil {
		encodedMeta = []byte("{}")
	}
	_, err = tx.Exec(ctx, `
		WITH next_seq AS (
			SELECT COALESCE(MAX(seq), 0) + 1 AS seq
			  FROM openfox.run_action_receipts
			 WHERE organization_id = openfox_private.current_organization_id()
			   AND run_id = $1::uuid
		)
		INSERT INTO openfox.run_action_receipts (
			organization_id, run_id, seq, action, resource_type, space_id, resource_id, identifier, name, meta
		)
		SELECT openfox_private.current_organization_id(), $1::uuid, seq, $2, $3, $4::uuid, $5::uuid, $6, $7, $8::jsonb
		  FROM next_seq
		 WHERE seq <= $9`,
		runID, action, resourceType, spaceID, receipt.ResourceID,
		boundedText(strings.TrimSpace(receipt.Identifier), 64),
		boundedText(strings.TrimSpace(receipt.Name), 255),
		string(encodedMeta), maxRunActionReceipts)
	return err
}

// LoadRunActionReceipts 读取本次 Run 已记录的全部服务端可信操作回执（按执行顺序）。
func LoadRunActionReceipts(ctx context.Context, tx pgx.Tx, runID string) ([]conversations.ExecutedAction, error) {
	if !membership.ValidateUUID(runID) {
		return nil, nil
	}
	rows, err := tx.Query(ctx, `
		SELECT action, resource_type, COALESCE(space_id::text, ''), resource_id::text, identifier, name, meta
		  FROM openfox.run_action_receipts
		 WHERE organization_id = openfox_private.current_organization_id()
		   AND run_id = $1::uuid
		 ORDER BY seq`, runID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []conversations.ExecutedAction{}
	for rows.Next() {
		var item conversations.ExecutedAction
		var rawMeta []byte
		if err := rows.Scan(&item.Action, &item.ResourceType, &item.SpaceID, &item.ResourceID, &item.Identifier, &item.Name, &rawMeta); err != nil {
			return nil, err
		}
		if len(rawMeta) > 0 {
			var meta map[string]string
			if json.Unmarshal(rawMeta, &meta) == nil && len(meta) > 0 {
				item.Meta = meta
			}
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

// BuildExecutedPayloadFromReceipts 把一组可信操作回执组装为 ACTION_EXECUTED 的 payload。
func BuildExecutedPayloadFromReceipts(actions []conversations.ExecutedAction) conversations.ExecutedPayload {
	payload := conversations.ExecutedPayload{Actions: actions}
	if len(actions) == 0 {
		return payload
	}
	first := actions[0]
	payload.Action = first.Action
	payload.ResourceType = first.ResourceType
	payload.SpaceID = first.SpaceID
	payload.ResourceID = first.ResourceID
	payload.Identifier = first.Identifier
	payload.Name = first.Name
	switch first.ResourceType {
	case "agent":
		payload.AgentID = first.ResourceID
	case "task":
		payload.TaskID = first.ResourceID
	}
	return payload
}
