package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"

	"github.com/jackc/pgx/v5"
	"openfox/internal/bots"
	"openfox/internal/collaboration"
	"openfox/internal/identity"
	"openfox/internal/membership"
	"openfox/internal/tenancy"
)

const botAccessDenied = bots.AccessDenied

type botPrincipalKey struct{}
type botWriteBodyKey struct{}

type botWriteObjectKey struct{}

func setBotWriteObject(ctx context.Context, id string) {
	if object, ok := ctx.Value(botWriteObjectKey{}).(*string); ok {
		*object = id
	}
}

func botWriteFields(r *http.Request, pattern string) bool {
	if r.Method == "GET" {
		return true
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, 1<<20+1))
	if err != nil || len(body) > 1<<20 {
		return false
	}
	r.Body = io.NopCloser(bytes.NewReader(body))
	*r = *r.WithContext(context.WithValue(r.Context(), botWriteBodyKey{}, json.RawMessage(body)))
	var fields map[string]json.RawMessage
	if json.Unmarshal(body, &fields) != nil || fields == nil {
		return false
	}
	for field := range fields {
		if r.Method == http.MethodPatch && field == "version" {
			continue
		}
		if strings.HasSuffix(pattern, "/comments") {
			switch field {
			case "id", "body", "client_comment_id", "reply_to_id":
				continue
			}
		} else {
			switch field {
			case "title", "description", "acceptance", "priority", "status_id", "type_id", "start_date", "due_date", "estimate":
				continue
			}
		}
		return false
	}
	return true
}

func botRouteAllowed(pattern, method string) bool {
	const space = "/v1/organizations/{organizationID}/spaces/{spaceID}"
	if !strings.HasPrefix(pattern, method+" ") {
		return false
	}
	switch pattern {
	case "GET " + taskBase, "GET " + taskBase + "/{taskID}", "POST " + taskBase, "PATCH " + taskBase + "/{taskID}",
		"GET " + taskBase + "/{taskID}/comments", "POST " + taskBase + "/{taskID}/comments",
		"GET " + space + "/iterations", "GET " + space + "/iterations/{iterationID}", "GET /v1/organizations/{organizationID}/projects":
		return true
	}
	return false
}

func botDenied() error { return collaboration.NewRuleError(403, "BOT_ACCESS_DENIED", botAccessDenied) }

func checkBotSpace(ctx context.Context, tx pgx.Tx, runID, spaceID string, write bool) error {
	if !membership.ValidateUUID(spaceID) {
		return botDenied()
	}
	return checkBotGrant(ctx, tx, runID, spaceID, write, true)
}

func checkBotGrant(ctx context.Context, tx pgx.Tx, runID, spaceID string, write, activeLease bool) error {
	var permission string
	err := tx.QueryRow(ctx, `SELECT g.permission FROM openfox.runs r JOIN openfox.bot_space_grants g ON g.organization_id=r.organization_id AND g.bot_id=r.bot_id
 JOIN openfox.bots b ON b.organization_id=r.organization_id AND b.id=r.bot_id
 JOIN openfox.organizations o ON o.id=b.organization_id
 JOIN openfox.conversations c ON c.organization_id=r.organization_id AND c.id=r.conversation_id
 JOIN openfox.organization_members m ON m.organization_id=r.organization_id AND m.user_id=r.actor_id AND m.status='ACTIVE'
 WHERE r.organization_id=openfox_private.current_organization_id() AND r.id=$1 AND r.actor_id=openfox_private.current_actor_id()
 AND (NOT $4 OR (r.state='RUNNING' AND r.lease_expires_at>clock_timestamp())) AND (NOT $3 OR (b.status='active' AND o.bots_enabled)) AND b.deleted_at IS NULL AND g.space_id=$2
 AND (c.bot_task_id IS NULL OR `+bots.TaskGrantSQL+`)
 AND (b.ask_policy='all' OR EXISTS(SELECT FROM openfox.bot_members bm WHERE bm.organization_id=b.organization_id AND bm.bot_id=b.id AND bm.member_id=r.actor_id))
 AND (NOT $3 OR r.bot_entry IN ('dm','automation') OR r.space_id=g.space_id OR (r.bot_entry='summon' AND EXISTS(SELECT FROM openfox.tasks t WHERE t.organization_id=c.organization_id AND t.id=c.bot_task_id AND t.deleted_at IS NULL AND t.space_id=g.space_id)))
 FOR SHARE OF g,b,m,o`, runID, spaceID, write, activeLease).Scan(&permission)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && write && permission != "write") {
		return botDenied()
	}
	if err != nil {
		return err
	}
	allowed, err := bots.AudienceCanRead(ctx, tx, runID, spaceID)
	if err == nil && !allowed {
		return botDenied()
	}
	return err
}

func (h *Handler) logBotRouteDenial(r *http.Request, principal identity.Principal, pattern string) error {
	scope := principal.RunScope
	selected, err := h.selectCollaboration(r.Context(), collaborationAuth{Auth: authContext{principal: principal}}, scope.OrganizationID)
	if err != nil {
		return err
	}
	return h.pool.RunForOrganization(r.Context(), scope.OrganizationID, tenancy.SourceUserRequest, staticCollaborationSelector(selected.Selection), func(ctx context.Context, tx pgx.Tx) error {
		kind, spaceID, objectID := "endpoint", "", ""
		if pattern == "DELETE "+taskBase+"/{taskID}" {
			parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
			if len(parts) == 7 && strings.EqualFold(parts[2], scope.OrganizationID) {
				kind, spaceID, objectID = bots.DeleteTask, parts[4], parts[6]
			}
		}
		return bots.RecordAccess(ctx, tx, scope.RunID, spaceID, "denied", kind, objectID)
	})
}

func (h *Handler) botDataTransaction(r *http.Request, selection tenancy.OrganizationSelection, p identity.Principal, fn func(context.Context, pgx.Tx) error) error {
	spaceID := r.PathValue("spaceID")
	if spaceID == "" {
		spaceID = r.URL.Query().Get("space_id")
	}
	action := "read"
	if r.Method != http.MethodGet {
		action = "write"
	}
	kind := r.Pattern
	switch kind {
	case "POST " + taskBase:
		kind = bots.CreateTask
	case "POST " + taskBase + "/{taskID}/comments":
		kind = bots.PostComment
	}
	objectID := r.PathValue("taskID")
	if objectID == "" {
		objectID = r.PathValue("iterationID")
	}
	var rejected, pending bool
	err := h.pool.RunForOrganization(r.Context(), selection.OrganizationID, tenancy.SourceUserRequest, staticCollaborationSelector(selection), func(ctx context.Context, tx pgx.Tx) error {
		err := pgx.BeginFunc(ctx, tx, func(inner pgx.Tx) error {
			if err := checkBotSpace(ctx, inner, p.RunScope.RunID, spaceID, action == "write"); err != nil {
				return err
			}
			var botID string
			var confirm bool
			if err := inner.QueryRow(ctx, `SELECT b.id::text,b.write_confirm OR EXISTS (
                    SELECT 1 FROM openfox.conversation_inputs i
                    WHERE i.organization_id=r.organization_id AND i.run_id=r.id AND i.body ~ '等我确认([。.]|$)'
                ) FROM openfox.runs r JOIN openfox.bots b ON b.organization_id=r.organization_id AND b.id=r.bot_id WHERE r.organization_id=$1 AND r.id=$2 AND r.actor_id=$3`, selection.OrganizationID, p.RunScope.RunID, p.UserID).Scan(&botID, &confirm); err != nil {
				return err
			}
			if action == "write" {
				body, ok := r.Context().Value(botWriteBodyKey{}).(json.RawMessage)
				if !ok {
					return bots.ErrInvalid
				}
				if r.Method == http.MethodPatch {
					kind = bots.UpdateTask
				}
				key := strings.TrimSpace(r.Header.Get("Idempotency-Key"))
				if key == "" && kind == bots.PostComment {
					var comment commentRequest
					if err := json.Unmarshal(body, &comment); err != nil {
						return err
					}
					key = comment.ClientCommentID
				}
				if !confirm && key != "" {
					if err := inner.QueryRow(ctx, `SELECT EXISTS(SELECT FROM openfox.bot_write_requests WHERE organization_id=$1 AND run_id=$2 AND request_key=$3 AND kind=$4)`, selection.OrganizationID, p.RunScope.RunID, key, kind).Scan(&confirm); err != nil {
						return err
					}
				}
				if !confirm {
					return fn(collaboration.WithBotAuthor(context.WithValue(ctx, botWriteObjectKey{}, &objectID), botID), inner)
				}
				if key == "" {
					var err error
					key, err = newUUID()
					if err != nil {
						return err
					}
				}
				_, err := inner.Exec(ctx, `INSERT INTO openfox.bot_write_requests(organization_id,run_id,bot_id,actor_id,space_id,task_id,kind,payload,request_key)
                    VALUES($1,$2,$3,$4,$5,nullif($6,'')::uuid,$7,$8,$9)
                    ON CONFLICT(organization_id,run_id,request_key,kind) DO NOTHING`, selection.OrganizationID, p.RunScope.RunID, botID, p.UserID, spaceID, objectID, kind, body, key)
				if err != nil {
					return err
				}
				var same bool
				err = inner.QueryRow(ctx, `SELECT space_id=$4 AND task_id IS NOT DISTINCT FROM nullif($5,'')::uuid AND payload=$6::jsonb FROM openfox.bot_write_requests WHERE organization_id=$1 AND run_id=$2 AND request_key=$3 AND kind=$7`, selection.OrganizationID, p.RunScope.RunID, key, spaceID, objectID, body, kind).Scan(&same)
				if err != nil {
					return err
				}
				if !same {
					return botDenied()
				}
				pending = true
				return nil
			}
			return fn(collaboration.WithBotAuthor(context.WithValue(ctx, botWriteObjectKey{}, &objectID), botID), inner)
		})
		if err != nil {
			status, _, _, _ := collaborationErrorParts(err)
			if status >= 500 && !errors.Is(err, pgx.ErrNoRows) && !strings.HasSuffix(r.Pattern, "/comments") {
				return err
			}
			rejected = true
			return bots.RecordAccess(ctx, tx, p.RunScope.RunID, spaceID, "denied", kind, objectID)
		}
		if pending {
			return nil
		}
		return bots.RecordAccess(ctx, tx, p.RunScope.RunID, spaceID, action, kind, objectID)
	})
	if err == nil && pending {
		return collaboration.NewRuleError(409, "BOT_CONFIRMATION_REQUIRED", "请在 Bot 主页的「需要你」确认这次写入。")
	}
	if err == nil && rejected {
		return botDenied()
	}
	return err
}
