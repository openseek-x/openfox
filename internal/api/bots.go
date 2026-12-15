package api

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"openfox/internal/automations"
	"openfox/internal/bots"
	"openfox/internal/collaboration"
	"openfox/internal/policy"
)

type botRequest struct {
	catalog bots.Catalog
	call    taskCall
	tx      pgx.Tx
	request *http.Request
	writer  http.ResponseWriter
}

type botOperation func(botRequest) (any, error)

func (h *Handler) registerBotRoutes(mux *http.ServeMux) {
	const base = "/v1/organizations/{organizationID}/bots"
	routes := []struct {
		method, path string
		operation    botOperation
		admin        bool
	}{
		{"GET", "", botRequest.list, false}, {"POST", "", botRequest.create, true},
		{"GET", "/templates", botRequest.templates, true},
		{"GET", "/{botID}/automations", botRequest.listBotAutomations, false}, {"POST", "/{botID}/automations", botRequest.createBotAutomation, false}, {"GET", "/{botID}/automations/{automationID}/runs", botRequest.botAutomationRuns, false},
		{"PATCH", "/{botID}/automations/{automationID}", botRequest.toggleBotAutomation, false},
		{"GET", "/settings", botRequest.settings, false}, {"PUT", "/settings", botRequest.setSettings, true},
		{"GET", "/{botID}", botRequest.get, false}, {"PATCH", "/{botID}", botRequest.update, true}, {"DELETE", "/{botID}", botRequest.remove, true},
		{"GET", "/{botID}/memory", botRequest.memory, true}, {"PUT", "/{botID}/memory", botRequest.setMemory, true}, {"DELETE", "/{botID}/memory", botRequest.setMemory, true},
		{"GET", "/{botID}/members", botRequest.members, true}, {"PUT", "/{botID}/members", botRequest.setMembers, true},
		{"GET", "/{botID}/space-grants", botRequest.grants, true}, {"PUT", "/{botID}/space-grants/{spaceID}", botRequest.setGrant, true},
		{"GET", "/{botID}/confirmations", botRequest.confirmations, false},
		{"POST", "/{botID}/confirmations/{decisionID}", botRequest.decide, false},
		{"GET", "/{botID}/runs", botRequest.runs, false}, {"GET", "/{botID}/runs/{runID}", botRequest.runs, false},
		{"POST", "/{botID}/tasks/{taskID}/summon", botRequest.summon, false},
		{"GET", "/{botID}/chats", botRequest.chats, false}, {"POST", "/{botID}/chats", botRequest.createChat, false},
		{"GET", "/{botID}/chats/{chatID}/messages", botRequest.messages, false},
		{"POST", "/{botID}/chats/{chatID}/messages", botRequest.send, false},
		{"DELETE", "/{botID}/space-grants/{spaceID}", botRequest.setGrant, true},
	}
	for _, route := range routes {
		mux.HandleFunc(route.method+" "+base+route.path, func(w http.ResponseWriter, r *http.Request) {
			call, ok := h.beginTaskCall(w, r, route.method != "GET")
			if !ok {
				return
			}
			if call.selected.Auth.principal.RunScope != nil {
				writeError(w, r, 403, "RUN_TOKEN_FORBIDDEN", "bot management requires a member session")
				return
			}
			var result any
			var deniedSummon error
			err := call.run(h, r, func(ctx context.Context, tx pgx.Tx, _ collaboration.Service) error {
				catalog, err := bots.Open(ctx, tx, call.organizationID, call.selected.Actor.UserID)
				if err != nil {
					return err
				}
				if route.admin && !catalog.Admin {
					return bots.ErrForbidden
				}
				req := botRequest{catalog, call, tx, r.WithContext(ctx), w}
				if route.path == "/{botID}/tasks/{taskID}/summon" {
					err = pgx.BeginFunc(ctx, tx, func(inner pgx.Tx) error {
						op := req
						op.tx = inner
						var e error
						result, e = route.operation(op)
						return e
					})
					if errors.Is(err, bots.ErrForbidden) || errors.Is(err, bots.ErrDisabled) {
						deniedSummon = err
						reason := policy.ReasonActionForbidden
						if errors.Is(err, bots.ErrDisabled) {
							reason = "bot_disabled"
						}
						// 召唤已回滚，在外层事务单独保留拒绝决定。
						actor := call.selected.Actor
						return recordCollaborationDecision(ctx, tx, collaborationRequestID(w, r), call.organizationID, actor,
							"bot.summon_denied", "bot", req.id(), "", actor.AuthorizationVersion, policy.Deny(reason),
							map[string]string{"source": r.PathValue("taskID")})
					}
					return err
				}
				result, err = route.operation(req)
				return err
			})
			if err == nil && deniedSummon != nil {
				err = deniedSummon
			}
			if err != nil {
				writeBotError(w, r, err)
				return
			}
			if result == nil {
				w.WriteHeader(http.StatusNoContent)
				return
			}
			status := http.StatusOK
			if route.method == "POST" {
				status = http.StatusCreated
			}
			writeJSON(w, status, result)
		})
	}
}

type botOwnerContact struct{ name string }

func (e *botOwnerContact) Error() string { return bots.ErrForbidden.Error() }

func writeBotError(w http.ResponseWriter, r *http.Request, err error) {
	var pgErr *pgconn.PgError
	var contact *botOwnerContact
	switch {
	case errors.As(err, &contact):
		writeErrorDetails(w, r, 403, "BOT_FORBIDDEN", "you cannot use this bot; contact its owner", map[string]any{"owner_name": contact.name})
	case errors.Is(err, bots.ErrOwnerInvalid):
		writeError(w, r, 400, "BOT_OWNER_INVALID", "select an active organization administrator as the bot owner")
	case errors.Is(err, bots.ErrInvalid):
		writeError(w, r, 400, "INVALID_REQUEST", "invalid bot configuration")
	case errors.Is(err, bots.ErrForbidden):
		writeError(w, r, 403, "BOT_FORBIDDEN", "you cannot use this bot; contact its owner")
	case errors.Is(err, bots.ErrDisabled):
		writeError(w, r, 409, "BOT_DISABLED", "bots are disabled")
	case errors.Is(err, pgx.ErrNoRows):
		writeError(w, r, 404, "NOT_FOUND", "bot is unavailable")
	case errors.As(err, &pgErr) && pgErr.ConstraintName == "bots_live_name":
		writeError(w, r, 409, "BOT_NAME_CONFLICT", "a bot with this name already exists")
	case errors.As(err, &pgErr) && (pgErr.Code == "22P02" || pgErr.Code == "23514" || pgErr.Code == "23503"):
		writeError(w, r, 400, "INVALID_REQUEST", "invalid bot configuration")
	default:
		writeCollaborationError(w, r, err)
	}
}

func (req botRequest) decode(input any) error {
	if err := decodeJSON(req.writer, req.request, input); err != nil {
		return bots.ErrInvalid
	}
	return nil
}
func (req botRequest) id() string { return req.request.PathValue("botID") }
func (req botRequest) audit(action, id string, meta map[string]string) error {
	actor := req.call.selected.Actor
	return recordCollaborationAudit(req.request.Context(), req.tx, collaborationRequestID(req.writer, req.request), req.call.organizationID, actor, action, "bot", id, req.request.PathValue("spaceID"), actor.AuthorizationVersion, meta)
}
func (req botRequest) list() (any, error) {
	spaceID := req.request.URL.Query().Get("space_id")
	if spaceID != "" {
		if err := req.call.authorizeSpace(req.request.Context(), req.tx, collaboration.Service{}, spaceID, "space.read", ""); err != nil {
			return nil, err
		}
	}
	catalog := req.catalog
	if req.request.URL.Query().Get("usable") == "true" {
		catalog.Admin = false
	}
	list, err := catalog.List(req.request.Context(), req.tx, "", spaceID)
	return map[string]any{"bots": list}, err
}
func (req botRequest) get() (any, error) {
	list, err := req.catalog.List(req.request.Context(), req.tx, req.id(), "")
	if err != nil {
		return nil, err
	}
	if len(list) == 0 {
		owner, err := req.catalog.RestrictedOwner(req.request.Context(), req.tx, req.id())
		if err != nil {
			return nil, err
		}
		if owner != "" {
			return nil, &botOwnerContact{name: owner}
		}
		return nil, bots.ErrForbidden
	}
	return list[0], nil
}
func (req botRequest) create() (any, error) {
	var input struct {
		bots.CreateInput
		Recommended *automations.BotAutomation `json:"recommended_automation"`
	}
	if err := req.decode(&input); err != nil {
		return nil, err
	}
	enabled, err := req.catalog.Enabled(req.request.Context(), req.tx)
	if err != nil {
		return nil, err
	}
	if !enabled {
		return nil, bots.ErrDisabled
	}
	id, err := req.catalog.Create(req.request.Context(), req.tx, input.CreateInput)
	if err != nil {
		return nil, err
	}
	if input.Recommended != nil {
		input.Recommended.Enabled = false
		if _, err := (automations.Service{}).CreateBot(req.request.Context(), req.tx, req.catalog, id, *input.Recommended); err != nil {
			return nil, err
		}
	}
	return map[string]string{"id": id}, req.audit("bot.created", id, nil)
}
func (req botRequest) update() (any, error) {
	var input bots.Patch
	if err := req.decode(&input); err != nil {
		return nil, err
	}
	if err := req.catalog.Update(req.request.Context(), req.tx, req.id(), input); err != nil {
		return nil, err
	}
	return nil, req.audit("bot.updated", req.id(), nil)
}
func (req botRequest) remove() (any, error) {
	var input struct {
		ConfirmName string `json:"confirm_name"`
	}
	if err := req.decode(&input); err != nil {
		return nil, err
	}
	if err := req.catalog.Delete(req.request.Context(), req.tx, req.id(), input.ConfirmName); err != nil {
		return nil, err
	}
	return nil, req.audit("bot.deleted", req.id(), nil)
}
func (req botRequest) settings() (any, error) {
	enabled, err := req.catalog.Enabled(req.request.Context(), req.tx)
	return map[string]bool{"enabled": enabled, "can_manage": req.catalog.Admin}, err
}
func (req botRequest) setSettings() (any, error) {
	var input struct {
		Enabled *bool `json:"enabled"`
	}
	if err := req.decode(&input); err != nil || input.Enabled == nil {
		return nil, bots.ErrInvalid
	}
	if err := req.catalog.SetEnabled(req.request.Context(), req.tx, *input.Enabled); err != nil {
		return nil, err
	}
	status := "disabled"
	if *input.Enabled {
		status = "enabled"
	}
	return nil, req.audit("organization.bots_changed", req.catalog.OrganizationID, map[string]string{"status": status})
}
func (req botRequest) members() (any, error) {
	return req.catalog.Members(req.request.Context(), req.tx, req.id())
}

func (req botRequest) chats() (any, error) {
	items, err := req.catalog.Chats(req.request.Context(), req.tx, req.id())
	return map[string]any{"chats": items}, err
}

func (req botRequest) runs() (any, error) {
	query := req.request.URL.Query()
	filter := bots.RunFilter{ID: req.request.PathValue("runID"), Actor: query.Get("actor_id"), Space: query.Get("space_id"), Entry: query.Get("entry")}
	for name, dest := range map[string]**time.Time{"from": &filter.From, "until": &filter.Until} {
		if raw := query.Get(name); raw != "" {
			value, err := time.Parse(time.RFC3339, raw)
			if err != nil {
				return nil, bots.ErrInvalid
			}
			*dest = &value
		}
	}
	items, err := req.catalog.Runs(req.request.Context(), req.tx, req.id(), filter)
	if err != nil {
		return nil, err
	}
	if filter.ID != "" {
		if len(items) == 0 {
			return nil, bots.ErrForbidden
		}
		return req.catalog.RunDetail(req.request.Context(), req.tx, items[0], req.call.requester())
	}
	return map[string]any{"runs": items}, nil
}

func (req botRequest) messages() (any, error) {
	var after int64
	if cursor := req.request.URL.Query().Get("after"); cursor != "" {
		value, err := strconv.ParseInt(cursor, 10, 64)
		if err != nil || value < 0 {
			return nil, bots.ErrInvalid
		}
		after = value
	}
	items, err := req.catalog.Messages(req.request.Context(), req.tx, req.id(), req.request.PathValue("chatID"), after)
	return map[string]any{"messages": items}, err
}

func (req botRequest) send() (any, error) {
	var input bots.SendInput
	if err := req.decode(&input); err != nil {
		return nil, err
	}
	return req.catalog.Send(req.request.Context(), req.tx, req.id(), req.request.PathValue("chatID"), input, true)
}
func (req botRequest) createChat() (any, error) {
	var input struct {
		Title string `json:"title"`
		Main  bool   `json:"main"`
	}
	if err := req.decode(&input); err != nil {
		return nil, err
	}
	return req.catalog.CreateChat(req.request.Context(), req.tx, req.id(), input.Title, input.Main)
}
func (req botRequest) setMembers() (any, error) {
	var input bots.MemberSelection
	if err := req.decode(&input); err != nil {
		return nil, err
	}
	if err := req.catalog.SetMembers(req.request.Context(), req.tx, req.id(), input); err != nil {
		return nil, err
	}
	return nil, req.audit("bot.members_changed", req.id(), map[string]string{"scope": input.AskPolicy})
}
func (req botRequest) grants() (any, error) {
	grants, err := req.catalog.Grants(req.request.Context(), req.tx, req.id())
	return map[string]any{"grants": grants}, err
}
func (req botRequest) setGrant() (any, error) {
	space := req.request.PathValue("spaceID")
	permission := "none"
	if req.request.Method == http.MethodPut {
		var input struct {
			Permission string `json:"permission"`
		}
		if err := req.decode(&input); err != nil || (input.Permission != "read" && input.Permission != "write") {
			return nil, bots.ErrInvalid
		}
		permission = input.Permission
	}
	old, err := req.catalog.SetGrant(req.request.Context(), req.tx, req.id(), space, permission)
	if err != nil {
		return nil, err
	}
	return nil, req.audit("bot.grant_changed", req.id(), map[string]string{"space_id": space, "result": old + "->" + permission})
}
