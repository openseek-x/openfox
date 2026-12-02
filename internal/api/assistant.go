package api

import (
	"context"
	"errors"
	"io"
	"net/http"

	"github.com/jackc/pgx/v5"

	"openfox/internal/agents"
	"openfox/internal/collaboration"
	"openfox/internal/conversations"
	"openfox/internal/dispatch"
	"openfox/internal/membership"
	"openfox/internal/policy"
	"openfox/internal/tenancy"
)

// 首页「小助手」接口（对齐 HiFox：PUT /agents/assistant、会话选择器、草稿卡确认 / 取消）。
func (h *Handler) registerAssistantRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /v1/organizations/{organizationID}/assistant/work-directory", h.assistantDirectory)
	mux.HandleFunc("PUT /v1/organizations/{organizationID}/assistant/work-directory", h.assistantDirectory)
	mux.HandleFunc("DELETE /v1/organizations/{organizationID}/conversation-workspace-recents", h.forgetWorkspaceRecent)
	mux.HandleFunc("GET /v1/organizations/{organizationID}/assistant", h.getAssistant)
	mux.HandleFunc("PUT /v1/organizations/{organizationID}/assistant", h.ensureAssistant)
	mux.HandleFunc("GET /v1/organizations/{organizationID}/assistant/sessions", h.listAssistantSessions)
	mux.HandleFunc("PATCH /v1/organizations/{organizationID}/conversations/{conversationID}/session", h.updateAssistantSession)
	mux.HandleFunc("POST /v1/organizations/{organizationID}/conversations/{conversationID}/runs/{runID}/retry", h.retryAssistantRun)
	mux.HandleFunc("POST /v1/organizations/{organizationID}/conversations/{conversationID}/messages/{messageID}/confirm", h.confirmProposal)
	mux.HandleFunc("DELETE /v1/organizations/{organizationID}/conversations/{conversationID}/messages/{messageID}/proposal", h.cancelProposal)
}

func (h *Handler) retryAssistantRun(w http.ResponseWriter, r *http.Request) {
	auth, selection, role, ok := h.conversationAuth(w, r)
	if !ok || !requireConversationCSRF(w, r, auth) {
		return
	}
	actor := conversationActor(auth, role, selection.AuthorizationVersion)
	err := h.runConversationTransaction(r, selection, func(ctx context.Context, tx pgx.Tx) error {
		return (conversations.Service{}).RetryAssistantRun(ctx, tx, selection.OrganizationID, r.PathValue("conversationID"), r.PathValue("runID"), actor)
	})
	if err != nil {
		writeAssistantError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type assistantSessionRequest struct {
	Title    *string `json:"title"`
	Archived *bool   `json:"archived"`
}

// proposalConfirmRequest 是高风险确认条的确认请求体（无表单/选择框字段，留空或传 {} 即可）。
type proposalConfirmRequest struct{}

func (h *Handler) getAssistant(w http.ResponseWriter, r *http.Request) {
	auth, ok := h.authenticateAgent(w, r, false)
	if !ok {
		return
	}
	item, err := (agents.PostgresStore{Pool: h.pool}).GetAssistant(r.Context(), auth.Selection, h.agentActor(auth, r))
	if err != nil {
		writeAssistantError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"assistant": item})
}

func (h *Handler) ensureAssistant(w http.ResponseWriter, r *http.Request) {
	auth, ok := h.authenticateAgent(w, r, true)
	if !ok {
		return
	}
	var input agents.AssistantInput
	if err := decodeJSON(w, r, &input); err != nil {
		writeError(w, r, http.StatusBadRequest, "INVALID_REQUEST", "request body is invalid")
		return
	}
	item, err := (agents.PostgresStore{Pool: h.pool}).EnsureAssistant(r.Context(), auth.Selection, h.agentActor(auth, r), input)
	if err != nil {
		writeAssistantError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"assistant": item})
}

func (h *Handler) listAssistantSessions(w http.ResponseWriter, r *http.Request) {
	auth, selection, role, ok := h.conversationAuth(w, r)
	if !ok {
		return
	}
	actor := conversationActor(auth, role, selection.AuthorizationVersion)
	var items []conversations.AssistantSession
	err := h.runConversationTransaction(r, selection, func(ctx context.Context, tx pgx.Tx) error {
		var err error
		items, err = (conversations.Service{}).ListAssistantSessions(ctx, tx, selection.OrganizationID, actor)
		return err
	})
	if err != nil {
		writeConversationError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"sessions": items})
}

func (h *Handler) updateAssistantSession(w http.ResponseWriter, r *http.Request) {
	auth, selection, role, ok := h.conversationAuth(w, r)
	if !ok || !requireConversationCSRF(w, r, auth) {
		return
	}
	var input assistantSessionRequest
	if err := decodeJSON(w, r, &input); err != nil {
		writeConversationError(w, r, conversations.ErrInvalidRequest)
		return
	}
	actor := conversationActor(auth, role, selection.AuthorizationVersion)
	requestID := collaborationRequestID(w, r)
	conversationID := r.PathValue("conversationID")
	var item conversations.AssistantSession
	err := h.runConversationTransaction(r, selection, func(ctx context.Context, tx pgx.Tx) error {
		var err error
		item, err = (conversations.Service{}).UpdateAssistantSession(ctx, tx, selection.OrganizationID, conversationID, actor,
			conversations.SessionUpdate{Title: input.Title, Archived: input.Archived})
		if err != nil {
			return err
		}
		return recordConversationAudit(ctx, tx, requestID, selection.OrganizationID, actor,
			"conversation.session_updated", "conversation", item.ID, item.SpaceID, nil)
	})
	if err != nil {
		writeConversationError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, item)
}

// confirmProposal 按已锁定的高风险确认条目标鉴权并执行，标记已确认并追加执行结果，
// 全部在一个事务里，用当前成员自己的权限。重复确认返回 409 PROPOSAL_RESOLVED。
func (h *Handler) confirmProposal(w http.ResponseWriter, r *http.Request) {
	auth, ok := h.authenticateAgent(w, r, true)
	if !ok {
		return
	}
	var input proposalConfirmRequest
	if err := decodeJSON(w, r, &input); err != nil && !errors.Is(err, io.EOF) {
		writeError(w, r, http.StatusBadRequest, "INVALID_REQUEST", "request body is invalid")
		return
	}
	organizationID := auth.Selection.OrganizationID
	conversationActorValue := conversations.Actor{UserID: auth.Actor.UserID, Role: auth.Actor.Role, AuthorizationVersion: auth.Actor.AuthorizationVersion}
	agentActorValue := h.agentActor(auth, r)
	collab := collaborationAuth{Auth: auth.Auth, Selection: auth.Selection, Actor: auth.Actor}
	requestID := collaborationRequestID(w, r)
	service := conversations.Service{}
	var proposalMessage, executedMessage conversations.Message
	var archiveCancellations dispatch.AgentRunCancellation
	err := h.pool.RunForOrganization(r.Context(), organizationID, tenancy.SourceUserRequest,
		staticCollaborationSelector(auth.Selection), func(ctx context.Context, tx pgx.Tx) error {
			proposal, err := service.LockProposal(ctx, tx, organizationID, r.PathValue("conversationID"), r.PathValue("messageID"), conversationActorValue)
			if err != nil {
				return err
			}
			conf := proposal.Payload.Confirmation
			if conf == nil || !membership.ValidateUUID(conf.TargetID) {
				return conversations.ErrProposalNotFound
			}
			executed := conversations.ExecutedPayload{Action: proposal.Payload.Action, ProposalID: proposal.MessageID, SpaceID: conf.SpaceID}
			switch proposal.Payload.Action {
			case conversations.ActionDeleteTask:
				collabService := collaboration.Service{CancelTaskGateRuns: dispatch.CancelTaskGateRuns}
				access, err := collabService.LoadSpaceAccess(ctx, tx, organizationID, conf.SpaceID, auth.Actor.UserID)
				if err != nil {
					return err
				}
				decision := collaborationSpaceDecision(policy.ActionDeleteObject, organizationID, collab, access, conf.TargetID)
				if !decision.Allowed() {
					return decisionError{decision: decision}
				}
				task, err := collabService.GetTask(ctx, tx, organizationID, conf.SpaceID, conf.TargetID, auth.Actor)
				if err != nil {
					return err
				}
				if err := collabService.DeleteTask(ctx, tx, organizationID, conf.SpaceID, task.ID, auth.Actor, task.Version, requestID); err != nil {
					return err
				}
				executed.ResourceType, executed.SpaceID, executed.TaskID, executed.ResourceID, executed.Identifier, executed.Name = "task", task.SpaceID, task.ID, task.ID, task.DisplayID, task.Title
			case conversations.ActionArchiveAgent:
				archived, cancels, err := agents.ArchiveInTx(ctx, tx, auth.Selection, agentActorValue, conf.SpaceID, conf.TargetID)
				if err != nil {
					return err
				}
				archiveCancellations = cancels
				executed.ResourceType, executed.SpaceID, executed.AgentID, executed.ResourceID, executed.Name = "agent", archived.SpaceID, archived.ID, archived.ID, archived.Name
			case conversations.ActionCompleteIteration:
				collabService := collaboration.Service{}
				access, err := collabService.LoadSpaceAccess(ctx, tx, organizationID, conf.SpaceID, auth.Actor.UserID)
				if err != nil {
					return err
				}
				decision := collaborationSpaceDecision(policy.ActionManageSpace, organizationID, collab, access, "")
				if !decision.Allowed() {
					return decisionError{decision: decision}
				}
				if err := access.RequireWritable(); err != nil {
					return err
				}
				current, err := collabService.GetIteration(ctx, tx, organizationID, conf.SpaceID, conf.TargetID)
				if err != nil {
					return err
				}
				// 按确认条锁定的去向决定未完成任务归属；显式 next/backlog 优先，仅 target 才取目标迭代 ID。
				target := conf.MoveUnfinishedTo
				switch target {
				case "next", "backlog":
				case "target":
					if conf.TargetIterationID != "" {
						target = conf.TargetIterationID
					} else {
						target = "backlog"
					}
				default:
					if conf.TargetIterationID != "" {
						target = conf.TargetIterationID
					} else {
						target = "backlog"
					}
				}
				completed, err := collabService.CompleteIteration(ctx, tx, organizationID, conf.SpaceID, current.ID, auth.Actor, current.Version, target)
				if err != nil {
					return err
				}
				executed.ResourceType, executed.SpaceID, executed.ResourceID, executed.Name = "iteration", conf.SpaceID, completed.ID, completed.Name
			case conversations.ActionDeleteIteration:
				collabService := collaboration.Service{}
				access, err := collabService.LoadSpaceAccess(ctx, tx, organizationID, conf.SpaceID, auth.Actor.UserID)
				if err != nil {
					return err
				}
				decision := collaborationSpaceDecision(policy.ActionManageSpace, organizationID, collab, access, "")
				if !decision.Allowed() {
					return decisionError{decision: decision}
				}
				if err := access.RequireWritable(); err != nil {
					return err
				}
				current, err := collabService.GetIteration(ctx, tx, organizationID, conf.SpaceID, conf.TargetID)
				if err != nil {
					return err
				}
				if err := collabService.DeleteIteration(ctx, tx, organizationID, conf.SpaceID, current.ID, current.Version); err != nil {
					return err
				}
				executed.ResourceType, executed.SpaceID, executed.ResourceID, executed.Name = "iteration", conf.SpaceID, current.ID, current.Name
			case conversations.ActionDeleteAutomation:
				collabService := collaboration.Service{}
				access, err := collabService.LoadSpaceAccess(ctx, tx, organizationID, conf.SpaceID, auth.Actor.UserID)
				if err != nil {
					return err
				}
				decision := collaborationSpaceDecision(policy.ActionDeleteObject, organizationID, collab, access, conf.TargetID)
				if !decision.Allowed() {
					return decisionError{decision: decision}
				}
				current, err := h.automationService().Get(ctx, tx, conf.SpaceID, conf.TargetID, true)
				if err != nil {
					return err
				}
				if err := h.automationService().Delete(ctx, tx, conf.SpaceID, current.ID, current.Version); err != nil {
					return err
				}
				executed.ResourceType, executed.SpaceID, executed.ResourceID, executed.Name = "automation", conf.SpaceID, current.ID, current.Title
			default:
				return conversations.ErrProposalNotFound
			}
			executedMessage, err = service.ResolveProposal(ctx, tx, proposal, conversations.ProposalConfirmed, &executed)
			if err != nil {
				return err
			}
			proposalMessage, err = service.LoadMessage(ctx, tx, proposal.MessageID)
			if err != nil {
				return err
			}
			return recordConversationAudit(ctx, tx, requestID, organizationID, conversationActorValue,
				"conversation.proposal_confirmed", "message", proposal.MessageID, "", map[string]string{"resource_kind": proposalResourceKind(proposal.Payload.Action)})
		})
	if err != nil {
		writeAssistantError(w, r, err)
		return
	}
	h.publishRunCancels(archiveCancellations)
	writeJSON(w, http.StatusOK, map[string]any{"proposal": proposalMessage, "executed": executedMessage})
}

func (h *Handler) cancelProposal(w http.ResponseWriter, r *http.Request) {
	auth, selection, role, ok := h.conversationAuth(w, r)
	if !ok || !requireConversationCSRF(w, r, auth) {
		return
	}
	actor := conversationActor(auth, role, selection.AuthorizationVersion)
	requestID := collaborationRequestID(w, r)
	service := conversations.Service{}
	var result conversations.Message
	err := h.runConversationTransaction(r, selection, func(ctx context.Context, tx pgx.Tx) error {
		proposal, err := service.LockProposal(ctx, tx, selection.OrganizationID, r.PathValue("conversationID"), r.PathValue("messageID"), actor)
		if err != nil {
			return err
		}
		result, err = service.ResolveProposal(ctx, tx, proposal, conversations.ProposalCancelled, nil)
		if err != nil {
			return err
		}
		return recordConversationAudit(ctx, tx, requestID, selection.OrganizationID, actor,
			"conversation.proposal_cancelled", "message", proposal.MessageID, "", map[string]string{"resource_kind": proposalResourceKind(proposal.Payload.Action)})
	})
	if err != nil {
		writeAssistantError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"proposal": result})
}

// proposalResourceKind 是审计里记录的确认对象类型（SafeMetadata 只允许白名单键）。
func proposalResourceKind(action string) string {
	switch action {
	case conversations.ActionDeleteTask:
		return "task"
	case conversations.ActionCompleteIteration, conversations.ActionDeleteIteration:
		return "iteration"
	case conversations.ActionDeleteAutomation:
		return "automation"
	default:
		return "agent"
	}
}

func defaultValue(value, fallback string) string {
	if value == "" {
		return fallback
	}
	return value
}

// writeAssistantError 把草稿、Agent、会话、协作四类错误映射为 HTTP 响应。
func writeAssistantError(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, conversations.ErrForkHistoryReadOnly):
		writeError(w, r, http.StatusConflict, "FORK_HISTORY_READ_ONLY", "fork history actions are read-only")
	case errors.Is(err, conversations.ErrRunNotRetryable):
		writeError(w, r, http.StatusConflict, "RUN_NOT_RETRYABLE", "only failed runs with original user messages can be retried")
	case errors.Is(err, conversations.ErrProposalNotFound):
		writeError(w, r, http.StatusNotFound, "NOT_FOUND", "action proposal is not available")
	case errors.Is(err, conversations.ErrProposalResolved):
		writeError(w, r, http.StatusConflict, "PROPOSAL_RESOLVED", "action proposal was already handled")
	case errors.Is(err, agents.ErrNoAssistantSpace):
		writeError(w, r, http.StatusConflict, "NO_ASSISTANT_SPACE", "no space is available for the assistant")
	case isAgentError(err):
		writeAgentError(w, r, err)
	case isConversationError(err):
		writeConversationError(w, r, err)
	default:
		writeCollaborationError(w, r, err)
	}
}

func isAgentError(err error) bool {
	for _, target := range []error{agents.ErrNotFound, agents.ErrForbidden, agents.ErrVersionConflict, agents.ErrNameConflict,
		agents.ErrArchived, agents.ErrInvalidRequest, agents.ErrInvalidConfig, agents.ErrImmutableConfig} {
		if errors.Is(err, target) {
			return true
		}
	}
	return false
}

func isConversationError(err error) bool {
	for _, target := range []error{membership.ErrAuthorizationStale, conversations.ErrNotFound, conversations.ErrForbidden, conversations.ErrInvalidRequest,
		conversations.ErrVersionConflict, conversations.ErrConversationClosed, conversations.ErrConflict} {
		if errors.Is(err, target) {
			return true
		}
	}
	return false
}

func (h *Handler) assistantDirectory(w http.ResponseWriter, r *http.Request) {
	update := r.Method == http.MethodPut
	auth, ok := h.authenticateAgent(w, r, update)
	if !ok {
		return
	}
	var change *agents.AssistantDirectoryInput
	if update {
		var input struct {
			Version   uint64  `json:"version"`
			DeviceID  string  `json:"device_id"`
			Directory *string `json:"directory"`
		}
		if err := decodeJSON(w, r, &input); err != nil || input.Directory == nil || input.Version == 0 || !membership.ValidateUUID(input.DeviceID) {
			writeError(w, r, 400, "INVALID_REQUEST", "invalid directory settings")
			return
		}
		change = &agents.AssistantDirectoryInput{Version: input.Version, DeviceID: input.DeviceID, Directory: *input.Directory}
	}
	result, err := (agents.PostgresStore{Pool: h.pool}).AssistantDirectory(r.Context(), auth.Selection, h.agentActor(auth, r), change)
	if err != nil {
		writeAssistantError(w, r, err)
		return
	}
	writeJSON(w, 200, result)
}

func (h *Handler) forgetWorkspaceRecent(w http.ResponseWriter, r *http.Request) {
	auth, selection, role, ok := h.conversationAuth(w, r)
	if !ok || !requireConversationCSRF(w, r, auth) {
		return
	}
	agent, device := r.URL.Query().Get("agent_id"), r.URL.Query().Get("device_id")
	var input struct {
		Directory string `json:"directory"`
	}
	if !membership.ValidateUUID(agent) || !membership.ValidateUUID(device) || decodeJSON(w, r, &input) != nil || len(input.Directory) == 0 || len(input.Directory) > 1024 {
		writeError(w, r, 400, "INVALID_REQUEST", "invalid recent directory")
		return
	}
	actor := conversationActor(auth, role, selection.AuthorizationVersion)
	err := h.runConversationTransaction(r, selection, func(ctx context.Context, tx pgx.Tx) error {
		if err := (conversations.Service{}).CheckActor(ctx, tx, selection.OrganizationID, actor); err != nil {
			return err
		}
		return conversations.ForgetWorkDirectory(ctx, tx, selection.OrganizationID, actor.UserID, agent, device, input.Directory)
	})
	if err != nil {
		writeAssistantError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
