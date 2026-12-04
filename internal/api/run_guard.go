package api

// OPE-40 · Run 执行期 CLI 令牌（ofx_run_）的双层安全护栏与服务端可信操作回执。
//
// 1. 组织隔离：Run 令牌仅允许访问本 Run 所属组织（含跨组织路径拦截）。
// 2. 控制面极高危硬拦截（403 RUN_TOKEN_FORBIDDEN）：个人 PAT / 会话 / 密码 / 邮箱、成员增删改角色、
//    邀请管理、空间删除或停用、电脑增删/解绑/替换/重置密钥、Webhook 签名密钥或地址重置。
// 3. 高风险可确认操作拦截（403 CONFIRMATION_REQUIRED）：删除任务、删除/完成迭代、删除自动化、
//    以及归档 Agent（在 updateAgent 中按请求体判断）；引导 Agent 通过高风险确认卡交由用户确认。
// 4. 可信操作回执：Run 令牌执行成功的写操作由服务端记入 openfox.run_action_receipts，
//    Run 结束时自动生成 ACTION_EXECUTED 结果摘要卡，避免依赖模型输出 JSON。

import (
	"context"
	"net/http"
	"strings"

	"github.com/jackc/pgx/v5"

	"openfox/internal/dispatch"
	"openfox/internal/identity"
	"openfox/internal/tenancy"
)

type runTokenDecision struct {
	code    string
	message string
}

// guardedServeMux 保留 ServeMux 的路由匹配查询能力（供契约校验使用），同时为全部请求前置 Run 令牌护栏。
type guardedServeMux struct {
	mux   *http.ServeMux
	guard http.Handler
}

func (g *guardedServeMux) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	g.guard.ServeHTTP(w, r)
}

func (g *guardedServeMux) Handler(r *http.Request) (http.Handler, string) {
	return g.mux.Handler(r)
}

// runTokenGuardMiddleware 统一拦截所有持 ofx_run_ 令牌的请求，确保零遗漏。
func (h *Handler) runTokenGuardMiddleware(next *http.ServeMux) http.Handler {
	guard := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		token := bearerToken(r)
		if !identity.IsRunExecutionToken(token) {
			next.ServeHTTP(w, r)
			return
		}
		principal, err := h.auth.AuthenticateRunExecutionToken(r.Context(), token)
		if err != nil || principal.RunScope == nil {
			writeError(w, r, 401, "UNAUTHENTICATED", "run execution token is invalid or expired")
			return
		}
		scope := principal.RunScope
		targetOrg := extractOrganizationIDFromPath(r.URL.Path)
		if scope.Bot {
			_, pattern := next.Handler(r)
			if !strings.EqualFold(targetOrg, scope.OrganizationID) || !botRouteAllowed(pattern, r.Method) || !botWriteFields(r, pattern) {
				if err := h.logBotRouteDenial(r, principal, pattern); err != nil {
					writeError(w, r, 500, "INTERNAL_ERROR", "request could not be completed")
					return
				}
				writeError(w, r, 403, "BOT_ACCESS_DENIED", botAccessDenied)
				return
			}
			r = r.WithContext(context.WithValue(r.Context(), botPrincipalKey{}, principal))
		} else {
			if decision := checkRunTokenRoutePolicy(r.Method, r.URL.Path); decision != nil {
				writeError(w, r, 403, decision.code, decision.message)
				return
			}
			if targetOrg != "" && !strings.EqualFold(scope.OrganizationID, targetOrg) {
				writeError(w, r, 403, "RUN_TOKEN_FORBIDDEN", "run execution token is restricted to its own organization")
				return
			}
		}
		next.ServeHTTP(w, r)
	})
	return &guardedServeMux{mux: next, guard: guard}
}

func extractOrganizationIDFromPath(path string) string {
	rest, ok := strings.CutPrefix(path, "/v1/organizations/")
	if !ok {
		return ""
	}
	orgID, _, _ := strings.Cut(rest, "/")
	return orgID
}

// checkRunTokenRoutePolicy 按 HTTP 方法与路径实施双层护栏。
func checkRunTokenRoutePolicy(method, path string) *runTokenDecision {
	// 1. 个人安全与凭据接口：禁止 Run 令牌访问。
	if strings.HasPrefix(path, "/v1/me/tokens") ||
		strings.HasPrefix(path, "/v1/me/sessions") ||
		strings.HasPrefix(path, "/v1/me/password") ||
		strings.HasPrefix(path, "/v1/me/email") ||
		strings.HasPrefix(path, "/v1/invites/") {
		return &runTokenDecision{
			code:    "RUN_TOKEN_FORBIDDEN",
			message: "account security and personal token endpoints are not accessible with a run execution token",
		}
	}

	rest, hasOrg := strings.CutPrefix(path, "/v1/organizations/")
	if !hasOrg {
		return nil
	}
	_, sub, hasSub := strings.Cut(rest, "/")
	if !hasSub {
		return nil
	}
	parts := strings.Split(strings.Trim(sub, "/"), "/")
	if len(parts) == 0 {
		return nil
	}
	isMutation := method != http.MethodGet && method != http.MethodHead

	// 2. 控制面极高危：邀请、成员写操作、电脑写操作、空间删除/停用、Webhook 密钥。
	switch parts[0] {
	case "invites", "invite-links":
		if isMutation {
			return &runTokenDecision{code: "RUN_TOKEN_FORBIDDEN", message: "managing invitations requires human action in settings"}
		}
	case "members":
		if isMutation {
			return &runTokenDecision{code: "RUN_TOKEN_FORBIDDEN", message: "changing organization members or roles requires human action in settings"}
		}
	case "devices":
		if isMutation {
			return &runTokenDecision{code: "RUN_TOKEN_FORBIDDEN", message: "modifying or removing computers requires human action in settings"}
		}
	case "settings":
		if isMutation {
			return &runTokenDecision{code: "RUN_TOKEN_FORBIDDEN", message: "modifying organization settings requires human action"}
		}
	case "spaces":
		// DELETE /spaces/{spaceID} 或 POST /spaces/{spaceID}/retire
		if len(parts) == 2 && method == http.MethodDelete {
			return &runTokenDecision{code: "RUN_TOKEN_FORBIDDEN", message: "deleting a space requires human action in settings"}
		}
		if len(parts) == 3 && parts[2] == "retire" && method == http.MethodPost {
			return &runTokenDecision{code: "RUN_TOKEN_FORBIDDEN", message: "retiring a space requires human action in settings"}
		}
		// 空间内高风险可确认资源与 Webhook 密钥
		if len(parts) >= 4 {
			resource := parts[2]
			switch resource {
			case "tasks":
				if len(parts) == 4 && method == http.MethodDelete {
					return &runTokenDecision{
						code:    "CONFIRMATION_REQUIRED",
						message: "deleting a task is a high-risk action; ask the user to confirm via an openfox-action delete_task confirmation card",
					}
				}
			case "iterations":
				if len(parts) == 4 && method == http.MethodDelete {
					return &runTokenDecision{
						code:    "CONFIRMATION_REQUIRED",
						message: "deleting an iteration is a high-risk action; ask the user to confirm via an openfox-action delete_iteration confirmation card",
					}
				}
				if len(parts) == 5 && parts[4] == "complete" && method == http.MethodPost {
					return &runTokenDecision{
						code:    "CONFIRMATION_REQUIRED",
						message: "completing an iteration is a high-risk action; ask the user to confirm via an openfox-action complete_iteration confirmation card",
					}
				}
			case "automations":
				if len(parts) == 4 && method == http.MethodDelete {
					return &runTokenDecision{
						code:    "CONFIRMATION_REQUIRED",
						message: "deleting an automation is a high-risk action; ask the user to confirm via an openfox-action delete_automation confirmation card",
					}
				}
				if len(parts) >= 6 && (parts[len(parts)-1] == "signing-secret" || parts[len(parts)-1] == "webhook-url") {
					return &runTokenDecision{
						code:    "RUN_TOKEN_FORBIDDEN",
						message: "viewing or rotating webhook secrets requires human action in settings",
					}
				}
			}
		}
	}
	return nil
}

// recordRunReceiptInTx 在已有的租户事务里写入一条服务端可信操作回执（仅 Run 令牌触发）。
func recordRunReceiptInTx(ctx context.Context, tx pgx.Tx, principal identity.Principal, receipt dispatch.RunActionReceipt) {
	if principal.RunScope == nil || principal.RunScope.RunID == "" {
		return
	}
	// 回执记录失败不应回滚主业务，但正常情况下总能落盘。
	_ = dispatch.RecordRunActionReceipt(ctx, tx, principal.RunScope.RunID, receipt)
}

// recordRunReceipt 在独立租户事务里记录一条服务端可信操作回执（用于未在 API 层直接持 tx 的 Agent/Crew 接口）。
func (h *Handler) recordRunReceipt(ctx context.Context, selection tenancy.OrganizationSelection, principal identity.Principal, receipt dispatch.RunActionReceipt) {
	if h.pool == nil || principal.RunScope == nil || principal.RunScope.RunID == "" {
		return
	}
	_ = h.pool.RunForOrganization(ctx, selection.OrganizationID, tenancy.SourceUserRequest,
		staticCollaborationSelector(selection), func(ctx context.Context, tx pgx.Tx) error {
			return dispatch.RecordRunActionReceipt(ctx, tx, principal.RunScope.RunID, receipt)
		})
}
