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
	var fields map[string]json.RawMessage
	if json.Unmarshal(body, &fields) != nil || fields == nil {
		return false
	}
	for field := range fields {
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
	var permission string
	err := tx.QueryRow(ctx, `SELECT g.permission FROM openfox.runs r JOIN openfox.bot_space_grants g ON g.organization_id=r.organization_id AND g.bot_id=r.bot_id
 JOIN openfox.bots b ON b.organization_id=r.organization_id AND b.id=r.bot_id
 JOIN openfox.organization_members m ON m.organization_id=r.organization_id AND m.user_id=r.actor_id AND m.status='ACTIVE'
 WHERE r.organization_id=openfox_private.current_organization_id() AND r.id=$1 AND r.actor_id=openfox_private.current_actor_id()
 AND r.state='RUNNING' AND r.lease_expires_at>clock_timestamp() AND b.deleted_at IS NULL AND g.space_id=$2
 AND (b.ask_policy='all' OR EXISTS(SELECT FROM openfox.bot_members bm WHERE bm.organization_id=b.organization_id AND bm.bot_id=b.id AND bm.member_id=r.actor_id))
 AND (NOT $3 OR r.bot_entry='dm' OR r.space_id=g.space_id)
 FOR SHARE OF g,b,m`, runID, spaceID, write).Scan(&permission)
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
	var rejected bool
	err := h.pool.RunForOrganization(r.Context(), selection.OrganizationID, tenancy.SourceUserRequest, staticCollaborationSelector(selection), func(ctx context.Context, tx pgx.Tx) error {
		err := pgx.BeginFunc(ctx, tx, func(inner pgx.Tx) error {
			if err := checkBotSpace(ctx, inner, p.RunScope.RunID, spaceID, action == "write"); err != nil {
				return err
			}
			var botID string
			if err := inner.QueryRow(ctx, `SELECT bot_id::text FROM openfox.runs WHERE organization_id=$1 AND id=$2 AND actor_id=$3`, selection.OrganizationID, p.RunScope.RunID, p.UserID).Scan(&botID); err != nil {
				return err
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
		return bots.RecordAccess(ctx, tx, p.RunScope.RunID, spaceID, action, kind, objectID)
	})
	if err == nil && rejected {
		return botDenied()
	}
	return err
}
