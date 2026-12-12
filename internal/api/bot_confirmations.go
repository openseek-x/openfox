package api

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/jackc/pgx/v5"
	"openfox/internal/bots"
	"openfox/internal/collaboration"
	"openfox/internal/conversations"
	"openfox/internal/policy"
)

type botConfirmation struct {
	ID       string          `json:"id"`
	RunID    string          `json:"run_id"`
	SpaceID  string          `json:"space_id"`
	TaskID   string          `json:"task_id,omitempty"`
	Kind     string          `json:"kind"`
	Payload  json.RawMessage `json:"payload"`
	State    string          `json:"state"`
	ResultID string          `json:"result_id,omitempty"`
}

const ownedConfirmations = `SELECT id::text,run_id::text,space_id::text,coalesce(task_id::text,''),kind,payload,state,coalesce(result_id::text,'')
 FROM openfox.bot_write_requests WHERE organization_id=$1 AND bot_id=$2 AND actor_id=$3`

func (req botRequest) confirmations() (any, error) {
	rows, err := req.tx.Query(req.request.Context(), ownedConfirmations+` AND state='pending' ORDER BY created_at,id`, req.catalog.OrganizationID, req.id(), req.catalog.UserID)
	if err != nil {
		return nil, err
	}
	requests, err := pgx.CollectRows(rows, pgx.RowToStructByPos[botConfirmation])
	if err != nil {
		return nil, err
	}
	// 已失权的成员不能从待办卡片取得空间原文。
	for i := range requests {
		err := checkBotGrant(req.request.Context(), req.tx, requests[i].RunID, requests[i].SpaceID, true, false)
		if err != nil {
			if !isBotDenial(err) {
				return nil, err
			}
			requests[i].Payload = json.RawMessage("{}")
		}
	}
	return map[string]any{"confirmations": requests}, nil
}

func isBotDenial(err error) bool {
	var rule *collaboration.RuleError
	return errors.As(err, &rule) && rule.Status == 403
}

func (req botRequest) decide() (any, error) {
	var input struct {
		Confirm *bool `json:"confirm"`
	}
	if err := req.decode(&input); err != nil || input.Confirm == nil {
		return nil, bots.ErrInvalid
	}
	ctx := req.request.Context()
	rows, err := req.tx.Query(ctx, ownedConfirmations+` AND id=$4 FOR UPDATE`, req.catalog.OrganizationID, req.id(), req.catalog.UserID, req.request.PathValue("decisionID"))
	if err != nil {
		return nil, err
	}
	item, err := pgx.CollectExactlyOneRow(rows, pgx.RowToStructByPos[botConfirmation])
	if err != nil {
		return nil, err
	}
	if item.State == "pending" {
		item.State = "rejected"
		if *input.Confirm {
			err = checkBotGrant(ctx, req.tx, item.RunID, item.SpaceID, true, false)
			if err == nil {
				err = pgx.BeginFunc(ctx, req.tx, func(tx pgx.Tx) error {
					writer := req
					writer.tx = tx
					var applyErr error
					item.ResultID, applyErr = writer.applyBotWrite(collaboration.WithBotAuthor(ctx, req.id()), item)
					return applyErr
				})
			}
			if err != nil {
				status, _, _, _ := collaborationErrorParts(err)
				if !isBotDenial(err) && status != 403 && status != 404 && !errors.Is(err, conversations.ErrForbidden) && !errors.Is(err, conversations.ErrNotFound) {
					return nil, err
				}
				item.State = "denied"
			} else {
				item.State = "confirmed"
			}
		}
		_, err = req.tx.Exec(ctx, `UPDATE openfox.bot_write_requests SET state=$3,result_id=nullif($4,'')::uuid WHERE organization_id=$1 AND id=$2`, req.catalog.OrganizationID, item.ID, item.State, item.ResultID)
		if err != nil {
			return nil, err
		}
		action := "denied"
		object := item.TaskID
		if item.State == "confirmed" {
			action = "write"
			object = item.ResultID
		}
		if err = bots.RecordAccess(ctx, req.tx, item.RunID, item.SpaceID, action, item.Kind, object); err != nil {
			return nil, err
		}
	}
	return map[string]string{"state": item.State, "result_id": item.ResultID}, nil
}

func (req botRequest) applyBotWrite(ctx context.Context, item botConfirmation) (string, error) {
	service := collaboration.Service{}
	org, actor := req.catalog.OrganizationID, req.call.selected.Actor
	switch item.Kind {
	case bots.CreateTask:
		if err := req.call.authorizeSpace(ctx, req.tx, service, item.SpaceID, policy.ActionCreateObject, item.ID); err != nil {
			return "", err
		}
		var in taskRequest
		if err := json.Unmarshal(item.Payload, &in); err != nil {
			return "", err
		}
		task, err := service.CreateTask(ctx, req.tx, org, item.SpaceID, actor, collaboration.TaskInput{ID: item.ID, Title: in.Title, TypeID: in.TypeID, StatusID: in.StatusID, Description: in.Description, Acceptance: in.Acceptance, Priority: in.Priority, StartDate: in.StartDate, DueDate: in.DueDate, Estimate: in.Estimate, RequestID: item.ID})
		return task.ID, err
	case bots.PostComment:
		var in commentRequest
		if err := json.Unmarshal(item.Payload, &in); err != nil {
			return "", err
		}
		if in.ID == "" {
			in.ID = item.ID
		}
		comment, err := (conversations.Service{}).PostComment(ctx, req.tx, org, item.SpaceID, item.TaskID, req.call.requester(), conversations.CommentInput{ID: in.ID, Body: in.Body, ClientCommentID: in.ClientCommentID, ReplyToID: in.ReplyToID})
		return comment.ID, err
	case "task.update":
		if err := req.call.authorizeSpace(ctx, req.tx, service, item.SpaceID, policy.ActionUpdateObject, item.TaskID); err != nil {
			return "", err
		}
		var in taskPatchRequest
		if err := json.Unmarshal(item.Payload, &in); err != nil {
			return "", err
		}
		task, err := service.UpdateTask(ctx, req.tx, org, item.SpaceID, item.TaskID, actor, collaboration.TaskUpdateInput{Version: in.Version, Title: in.Title, TypeID: in.TypeID, StatusID: in.StatusID, Description: in.Description, Acceptance: in.Acceptance, Priority: in.Priority, StartDate: in.StartDate, DueDate: in.DueDate, Estimate: in.Estimate, RequestID: item.ID})
		return task.ID, err
	}
	return "", bots.ErrInvalid
}
