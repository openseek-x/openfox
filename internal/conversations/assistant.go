package conversations

import (
	"context"
	"encoding/json"
	"errors"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/jackc/pgx/v5"

	"openfox/internal/membership"
)

// 小助手高风险确认条与执行结果卡（对齐 HiFox 的 action_proposal / action_executed）：
// 常规操作由 Agent 通过 openfox CLI 自主执行并由服务端自动生成 ACTION_EXECUTED 结果摘要卡；
// 仅高风险/不可逆操作允许输出一个 ```openfox-action 确认块，由中心拆成只读 ACTION_PROPOSAL 确认条，
// 用户点击确认或取消后由服务端执行并追加 ACTION_EXECUTED 消息。
const (
	MessageKindText     = "TEXT"
	MessageKindProposal = "ACTION_PROPOSAL"
	MessageKindExecuted = "ACTION_EXECUTED"

	// ActionCreateAgent / ActionCreateTask 仅用于用户消息的 assistant_action 快捷意图提示与 CLI 执行回执，不再生成表单草稿卡。
	ActionCreateAgent       = "create_agent"
	ActionCreateTask        = "create_task"
	ActionDeleteTask        = "delete_task"
	ActionArchiveAgent      = "archive_agent"
	ActionCompleteIteration = "complete_iteration"
	ActionDeleteIteration   = "delete_iteration"
	ActionDeleteAutomation  = "delete_automation"

	ProposalPending   = "pending"
	ProposalConfirmed = "confirmed"
	ProposalCancelled = "cancelled"

	BuiltinAssistant = "ASSISTANT"
)

// IsHighRiskProposalAction 判断动作是否属于高风险/不可逆确认动作。
func IsHighRiskProposalAction(action string) bool {
	switch action {
	case ActionDeleteTask, ActionArchiveAgent, ActionCompleteIteration, ActionDeleteIteration, ActionDeleteAutomation:
		return true
	default:
		return false
	}
}

// AssistantInstructions 返回内置「小助手」的最新系统指令（由派发层动态注入，避免存量账号固化旧指令）。
func AssistantInstructions() string {
	return `你是 OpenFox 的「小助手」，帮当前成员在组织里自主完成查询、创建与管理 Agent、任务、迭代、自动化、专项和小队等操作，也回答关于 OpenFox 使用的问题。
用中文简洁、直接地回答。

## 1. 常规操作（低/中风险）：直接通过 openfox CLI 自主执行
当前运行环境已经为你配置好 ` + "`openfox`" + ` CLI 凭据与默认组织/空间。所有查询、创建与编辑操作一律直接执行 ` + "`openfox`" + ` 命令完成，**不要**要求用户填表或弹出选择框：
- 查询类：` + "`openfox space list`" + `、` + "`openfox member list`" + `、` + "`openfox agent targets`" + `、` + "`openfox agent list`" + `、` + "`openfox task list`" + `、` + "`openfox task meta`" + `、` + "`openfox iteration list`" + `、` + "`openfox automation list`" + `、` + "`openfox project list`" + `、` + "`openfox crew list`" + `、` + "`openfox search`" + `（全部支持 ` + "`--output json`" + `）。
- 创建/编辑类（可逆操作）：直接调用 ` + "`openfox agent create/update`" + `、` + "`openfox task create/update/comment/run`" + `、` + "`openfox iteration create/update/start/tasks/config`" + `、` + "`openfox automation create/update/run`" + `、` + "`openfox project create/update`" + `、` + "`openfox crew create/update`" + `。
- 创建 Agent 前，先运行 ` + "`openfox agent targets --output json`" + ` 获取可用的电脑与 Runtime；如缺少关键信息（例如用户未说明想创建什么样的 Agent 或任务），先用纯文字简短追问，不要胡乱猜测，也不要输出表单块。
- CLI 执行成功后，中心会自动在对话中附加可信的结果摘要卡（带资源直达链接）；你在文字里简洁汇报做了什么与关键参数即可，不要编造未实际创建的 ID 或链接。

## 2. 高风险或不可逆操作：仅使用只读确认条
以下高风险操作严禁直接执行，必须先用 CLI 查清目标 ID、编号与影响范围，然后在回复末尾附上且只附上一个 ` + "`openfox-action`" + ` 代码块，等待用户点击确认按钮后由系统执行：
- 删除任务（` + "`delete_task`" + `）、归档 Agent（` + "`archive_agent`" + `）、完成迭代（` + "`complete_iteration`" + `）、删除迭代（` + "`delete_iteration`" + `）、删除自动化（` + "`delete_automation`" + `）。

高风险确认块格式（JSON）：
` + "```openfox-action" + `
{"action": "delete_task", "confirmation": {"space_id": "空间UUID", "target_id": "资源UUID", "identifier": "OPE-12", "name": "资源名称", "summary": "删除任务 OPE-12", "impact": "任务将移入回收站，未开始运行将被取消"}}
` + "```" + `
完成迭代时可额外带 ` + "`move_unfinished_to`" + `（` + "`backlog`" + ` / ` + "`next`" + ` / ` + "`target`" + `）与 ` + "`target_iteration_id`" + `，并在 ` + "`impact`" + ` 中写明未完成任务的去向。
- 一次回复最多一个 ` + "`openfox-action`" + ` 代码块；普通问答和已通过 CLI 执行完成的常规操作严禁输出 ` + "`openfox-action`" + ` 代码块。

## 3. 禁止自主执行的控制面极高危操作
删除或停用空间、移除或解绑电脑、增删组织成员或调整成员角色、管理个人访问令牌、查看或重置 Webhook 签名密钥，一律不得执行，只向用户说明在设置页手动操作。`
}

var (
	ErrProposalNotFound = errors.New("conversations: action proposal not found")
	ErrProposalResolved = errors.New("conversations: action proposal already resolved")
	ErrRunNotRetryable  = errors.New("conversations: run is not retryable")
)

const assistantRetrySourcePrefix = "assistant-retry:"

// AssistantRetrySourceRun identifies inputs that must be dispatched together,
// separately from ordinary messages in the same conversation.
func AssistantRetrySourceRun(source string) string {
	rest, ok := strings.CutPrefix(source, assistantRetrySourcePrefix)
	if !ok {
		return ""
	}
	runID, _, _ := strings.Cut(rest, ":")
	return runID
}

// RetryAssistantRun queues the original inputs once per failed run. Keeping
// message_id preserves the original action, attachments and history boundary.
func (s Service) RetryAssistantRun(ctx context.Context, tx pgx.Tx, orgID, conversationID, runID string, actor Actor) error {
	if !membership.ValidateUUID(conversationID) || !membership.ValidateUUID(runID) {
		return ErrInvalidRequest
	}
	conv, err := s.loadVisible(ctx, tx, orgID, conversationID, actor, true, true)
	if err != nil {
		return err
	}
	assistant, err := assistantConversation(ctx, tx, conv, actor)
	if err != nil {
		return err
	}
	if !assistant || conv.CrewID != "" {
		return ErrForbidden
	}
	if conv.Lifecycle != LifecycleOpen {
		return ErrConversationClosed
	}
	var state string
	err = tx.QueryRow(ctx, `
		SELECT state FROM openfox.runs
		 WHERE organization_id = openfox_private.current_organization_id()
		   AND conversation_id = $1::uuid AND id = $2::uuid AND agent_id = $3::uuid
		   AND actor_id = openfox_private.current_actor_id()`, conversationID, runID, conv.AgentID).Scan(&state)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	if state != "FAILED" {
		return ErrRunNotRetryable
	}
	// A failed run is terminal. Replay only message-backed inputs owned by
	// this caller, or none at all. The partial unique index guards replay.
	var eligible bool
	err = tx.QueryRow(ctx, `
		WITH originals AS (
			SELECT i.id, i.message_id, i.body, i.target_agent_id, i.trigger_kind, i.requested_start_at,
			       m.author_user_id = openfox_private.current_actor_id() AS owned,
			       row_number() OVER (ORDER BY i.created_at, i.id) - 1 AS position
			  FROM openfox.conversation_inputs i
			  LEFT JOIN openfox.messages m ON m.organization_id = i.organization_id
			    AND m.conversation_id = i.conversation_id AND m.id = i.message_id
			 WHERE i.organization_id = openfox_private.current_organization_id()
			   AND i.conversation_id = $1::uuid AND i.run_id = $2::uuid
		), eligible AS (
			SELECT COALESCE(bool_and(owned IS TRUE), false) AS ok FROM originals
		), inputs AS (
			INSERT INTO openfox.conversation_inputs
				(organization_id, conversation_id, message_id, body, target_agent_id, source_event_id, created_at, trigger_kind, requested_start_at)
			SELECT openfox_private.current_organization_id(), $1::uuid, message_id, body, target_agent_id,
			       $3::text || id::text, statement_timestamp() + position * interval '1 microsecond', trigger_kind, requested_start_at
			  FROM originals WHERE (SELECT ok FROM eligible)
			ON CONFLICT (organization_id, source_event_id) WHERE source_event_id IS NOT NULL DO NOTHING
			RETURNING organization_id, conversation_id, message_id, source_event_id
		), triggers AS (
			INSERT INTO openfox.execution_triggers
				(organization_id, source_event_id, source_kind, conversation_id, outcome)
			SELECT organization_id, source_event_id, 'message.mention', conversation_id, 'CREATED' FROM inputs
		), events AS (
			INSERT INTO openfox.execution_outbox (organization_id, kind, aggregate_id, payload)
			SELECT organization_id, 'conversation.input', message_id,
			       jsonb_build_object('conversation_id', conversation_id, 'message_id', message_id, 'agent_id', $4::uuid)
			  FROM inputs
		) SELECT ok FROM eligible`, conversationID, runID, assistantRetrySourcePrefix+strings.ToLower(runID)+":", conv.AgentID).Scan(&eligible)
	if err == nil && !eligible {
		return ErrRunNotRetryable
	}
	return err
}

// ConfirmationDraft 描述高风险/不可逆操作的只读确认摘要与目标标识；确认执行时服务端会再次鉴权并校验目标存在。
type ConfirmationDraft struct {
	SpaceID           string `json:"space_id,omitempty"`
	TargetID          string `json:"target_id"`
	Identifier        string `json:"identifier,omitempty"`
	Name              string `json:"name"`
	Summary           string `json:"summary,omitempty"`
	Impact            string `json:"impact,omitempty"`
	MoveUnfinishedTo  string `json:"move_unfinished_to,omitempty"`
	TargetIterationID string `json:"target_iteration_id,omitempty"`
}

type ProposalPayload struct {
	Action       string             `json:"action"`
	Status       string             `json:"status"`
	Risk         string             `json:"risk,omitempty"`
	Confirmation *ConfirmationDraft `json:"confirmation,omitempty"`
}

// ExecutedAction 是服务端验证过的单条资源执行回执（支持一次 Run 执行多项 CLI 操作合并展示）。
type ExecutedAction struct {
	Action       string            `json:"action"`
	ResourceType string            `json:"resource_type"`
	SpaceID      string            `json:"space_id,omitempty"`
	ResourceID   string            `json:"resource_id"`
	Identifier   string            `json:"identifier,omitempty"`
	Name         string            `json:"name"`
	Meta         map[string]string `json:"meta,omitempty"`
}

// ExecutedPayload 记录执行结果：既支持确认卡片单条执行，也支持 CLI 自主执行的一组服务端可信回执。
type ExecutedPayload struct {
	Action       string           `json:"action"`
	ResourceType string           `json:"resource_type,omitempty"`
	ProposalID   string           `json:"proposal_id,omitempty"`
	SpaceID      string           `json:"space_id,omitempty"`
	AgentID      string           `json:"agent_id,omitempty"`
	TaskID       string           `json:"task_id,omitempty"`
	ResourceID   string           `json:"resource_id,omitempty"`
	Identifier   string           `json:"identifier,omitempty"`
	Name         string           `json:"name"`
	Actions      []ExecutedAction `json:"actions,omitempty"`
}

// Proposal 是锁定后的待处理草稿。
type Proposal struct {
	MessageID      string
	ConversationID string
	AgentID        string
	Payload        ProposalPayload
}

var actionBlock = regexp.MustCompile("(?s)```openfox-action[ \\t]*\\r?\\n(.*?)\\r?\\n?```")

// SplitAssistantReply 从助手回复里取出第一个合法的高风险确认块，返回去掉该块后的正文。
// 模型输出属于不可信数据：只接受白名单内的高风险确认动作并按长度限界；不合法或非高风险动作时原样保留正文。
func SplitAssistantReply(body string) (string, *ProposalPayload) {
	match := actionBlock.FindStringSubmatchIndex(body)
	if match == nil {
		return body, nil
	}
	var raw struct {
		Action       string             `json:"action"`
		Confirmation *ConfirmationDraft `json:"confirmation"`
	}
	if err := json.Unmarshal([]byte(body[match[2]:match[3]]), &raw); err != nil {
		return body, nil
	}
	if !IsHighRiskProposalAction(raw.Action) || raw.Confirmation == nil {
		return body, nil
	}
	targetID := strings.TrimSpace(raw.Confirmation.TargetID)
	spaceID := strings.TrimSpace(raw.Confirmation.SpaceID)
	if !membership.ValidateUUID(targetID) || (spaceID != "" && !membership.ValidateUUID(spaceID)) {
		return body, nil
	}
	targetIter := strings.TrimSpace(raw.Confirmation.TargetIterationID)
	if targetIter != "" && !membership.ValidateUUID(targetIter) {
		targetIter = ""
	}
	moveTo := strings.ToLower(strings.TrimSpace(raw.Confirmation.MoveUnfinishedTo))
	if moveTo != "" && moveTo != "backlog" && moveTo != "next" && moveTo != "target" {
		moveTo = ""
	}
	draft := ConfirmationDraft{
		SpaceID:           spaceID,
		TargetID:          targetID,
		Identifier:        boundDraft(raw.Confirmation.Identifier, 64, false),
		Name:              boundDraft(raw.Confirmation.Name, 255, false),
		Summary:           boundDraft(raw.Confirmation.Summary, 500, false),
		Impact:            boundDraft(raw.Confirmation.Impact, 1000, true),
		MoveUnfinishedTo:  moveTo,
		TargetIterationID: targetIter,
	}
	if draft.Name == "" {
		draft.Name = draft.Identifier
	}
	payload := ProposalPayload{
		Action:       raw.Action,
		Status:       ProposalPending,
		Risk:         "high",
		Confirmation: &draft,
	}
	text := strings.TrimSpace(body[:match[0]] + body[match[1]:])
	return text, &payload
}

// boundDraft 去掉不可见控制字符并按字符数截断；multiline 时保留换行与制表符。
func boundDraft(value string, limit int, multiline bool) string {
	value = strings.Map(func(r rune) rune {
		if multiline && (r == '\n' || r == '\t') {
			return r
		}
		if unicode.IsControl(r) {
			return -1
		}
		return r
	}, strings.TrimSpace(value))
	if runes := []rune(value); len(runes) > limit {
		value = string(runes[:limit])
	}
	return value
}

// assistantConversation 判断这是不是发送人自己的小助手会话（消息无需 @ 即执行）。
// 阶段 2b 起小助手会话可以绑定 / 转为任务，绑定后仍是 1:1 会话，照常免 @。
func assistantConversation(ctx context.Context, tx pgx.Tx, conversation Conversation, actor Actor) (bool, error) {
	if conversation.OwnerUserID != actor.UserID {
		return false, nil
	}
	var builtin bool
	err := tx.QueryRow(ctx, `
		SELECT EXISTS (SELECT 1 FROM openfox.agents
		 WHERE organization_id = openfox_private.current_organization_id()
		   AND id = $1::uuid AND builtin_kind = 'ASSISTANT'
		   AND owner_user_id = openfox_private.current_actor_id())`, conversation.AgentID).Scan(&builtin)
	return builtin, err
}

// LockProposal 锁定会话所有者可处理的待确认草稿。草稿只能由会话所有者处理；
// 已确认或已取消的返回 ErrProposalResolved。
func (s Service) LockProposal(ctx context.Context, tx pgx.Tx, organizationID, conversationID, messageID string, actor Actor) (Proposal, error) {
	if !membership.ValidateUUID(conversationID) || !membership.ValidateUUID(messageID) {
		return Proposal{}, ErrProposalNotFound
	}
	conversation, err := s.loadVisible(ctx, tx, organizationID, conversationID, actor, true, true)
	if err != nil {
		return Proposal{}, err
	}
	if conversation.OwnerUserID != actor.UserID {
		return Proposal{}, ErrForbidden
	}
	if conversation.Lifecycle != LifecycleOpen {
		return Proposal{}, ErrConversationClosed
	}
	var payload []byte
	var seq int64
	err = tx.QueryRow(ctx, `
		SELECT payload, seq FROM openfox.messages
		 WHERE organization_id = openfox_private.current_organization_id()
		   AND conversation_id = $1::uuid AND id = $2::uuid AND kind = 'ACTION_PROPOSAL'
		 FOR UPDATE`, conversationID, messageID).Scan(&payload, &seq)
	if errors.Is(err, pgx.ErrNoRows) {
		return Proposal{}, ErrProposalNotFound
	}
	if err != nil {
		return Proposal{}, err
	}
	if conversation.ForkPrefixSeq > 0 && seq <= conversation.ForkPrefixSeq {
		return Proposal{}, ErrForkHistoryReadOnly
	}
	result := Proposal{MessageID: messageID, ConversationID: conversationID, AgentID: conversation.AgentID}
	if err := json.Unmarshal(payload, &result.Payload); err != nil {
		return Proposal{}, ErrProposalNotFound
	}
	if result.Payload.Status != ProposalPending {
		return Proposal{}, ErrProposalResolved
	}
	return result, nil
}

// ResolveProposal 把草稿标记为已确认或已取消；确认时同一事务内追加执行结果消息。
// 调用方必须先 LockProposal。
func (s Service) ResolveProposal(ctx context.Context, tx pgx.Tx, proposal Proposal, status string, executed *ExecutedPayload) (Message, error) {
	if status != ProposalConfirmed && status != ProposalCancelled {
		return Message{}, ErrInvalidRequest
	}
	proposal.Payload.Status = status
	updated, err := json.Marshal(proposal.Payload)
	if err != nil {
		return Message{}, err
	}
	summary := "操作已取消"
	if executed != nil {
		summary = "已确认执行：" + strings.TrimSpace(executed.Identifier+" "+executed.Name)
	}
	result, err := tx.Exec(ctx, `
		UPDATE openfox.messages
		   SET payload = $3::jsonb, body = $4
		 WHERE organization_id = openfox_private.current_organization_id()
		   AND conversation_id = $1::uuid AND id = $2::uuid AND kind = 'ACTION_PROPOSAL'
		   AND payload->>'status' = 'pending'
           AND NOT EXISTS (SELECT 1 FROM openfox.conversations c
             WHERE c.organization_id=messages.organization_id AND c.id=messages.conversation_id
               AND messages.seq<=c.fork_prefix_seq)`, proposal.ConversationID, proposal.MessageID, string(updated), summary)
	if err != nil {
		return Message{}, mapError(err)
	}
	if result.RowsAffected() != 1 {
		return Message{}, ErrProposalResolved
	}
	if executed == nil {
		return s.loadMessage(ctx, tx, "", proposal.MessageID)
	}
	body := ExecutedSummaryText(*executed)
	encoded, err := json.Marshal(executed)
	if err != nil {
		return Message{}, err
	}
	id, err := AppendAgentMessage(ctx, tx, proposal.ConversationID, proposal.AgentID, MessageKindExecuted, body, encoded)
	if err != nil {
		return Message{}, err
	}
	return s.loadMessage(ctx, tx, "", id)
}

// ExecutedSummaryText 生成 ACTION_EXECUTED 消息的纯文本摘要（用于列表预览与通知）。
func ExecutedSummaryText(executed ExecutedPayload) string {
	if len(executed.Actions) > 1 {
		return "已执行 " + strconv.Itoa(len(executed.Actions)) + " 项操作"
	}
	target := strings.TrimSpace(executed.Identifier + " " + executed.Name)
	switch executed.Action {
	case ActionCreateAgent:
		return "已创建 Agent：" + executed.Name
	case ActionCreateTask:
		return "已创建任务：" + target
	case ActionDeleteTask:
		return "已删除任务：" + target
	case ActionArchiveAgent:
		return "已归档 Agent：" + executed.Name
	case ActionCompleteIteration:
		return "已完成迭代：" + executed.Name
	case ActionDeleteIteration:
		return "已删除迭代：" + executed.Name
	case ActionDeleteAutomation:
		return "已删除自动化：" + executed.Name
	default:
		if target != "" {
			return "已执行：" + target
		}
		return "操作已完成"
	}
}

// LoadMessage 按 ID 读取当前组织里的一条消息（调用方负责可见性检查）。
func (s Service) LoadMessage(ctx context.Context, tx pgx.Tx, messageID string) (Message, error) {
	return s.loadMessage(ctx, tx, "", messageID)
}

// AppendAgentMessage 以 Agent 身份向会话追加一条消息，返回消息 ID。kind 为 TEXT 时 payload 必须为空。
func AppendAgentMessage(ctx context.Context, tx pgx.Tx, conversationID, agentID, kind, body string, payload []byte) (string, error) {
	var seq int64
	if err := tx.QueryRow(ctx, `
		UPDATE openfox.conversations
		   SET next_message_seq = next_message_seq + 1,
		       version = version + 1, updated_at = clock_timestamp()
		 WHERE organization_id = openfox_private.current_organization_id() AND id = $1::uuid
		RETURNING next_message_seq - 1`, conversationID).Scan(&seq); err != nil {
		return "", err
	}
	id, err := membership.NewID()
	if err != nil {
		return "", err
	}
	var encoded any
	if len(payload) > 0 {
		encoded = string(payload)
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO openfox.messages (
			organization_id, id, conversation_id, seq, author_kind, author_agent_id, body, kind, payload
		) VALUES (openfox_private.current_organization_id(), $1::uuid, $2::uuid, $3, 'AGENT',
		          $4::uuid, $5, $6, $7::jsonb)`,
		id, conversationID, seq, agentID, body, kind, encoded); err != nil {
		return "", mapError(err)
	}
	return id, nil
}

// AssistantSession 是小助手会话选择器里的一项（对齐 HiFox 的 session_picker）。
// Title 为空时取第一条用户消息的开头，仍为空则前端显示「无标题会话」。
type AssistantSession struct {
	ID         string     `json:"id"`
	SpaceID    string     `json:"space_id"`
	AgentID    string     `json:"agent_id"`
	Title      string     `json:"title"`
	Lifecycle  string     `json:"lifecycle"`
	Version    uint64     `json:"version"`
	ArchivedAt *time.Time `json:"archived_at,omitempty"`
	CreatedAt  time.Time  `json:"created_at"`
	UpdatedAt  time.Time  `json:"updated_at"`
}

// SessionUpdate 是会话的重命名 / 归档。Title 为空串表示清除标题。
type SessionUpdate struct {
	Title    *string
	Archived *bool
}

const (
	// MaxAssistantSessions 是会话选择器一次返回的上限（含已归档），超出的旧会话不显示。
	MaxAssistantSessions = 200
	maxSessionTitle      = 200
)

const assistantSessionColumns = `
	c.id::text, c.space_id::text, c.agent_id::text,
	COALESCE(c.title, (SELECT left(btrim(m.body), 80) FROM openfox.messages m
	                    WHERE m.organization_id = c.organization_id AND m.conversation_id = c.id
	                      AND m.author_kind = 'USER' AND m.kind = 'TEXT'
	                    ORDER BY m.seq LIMIT 1), ''),
	c.lifecycle, c.version, c.archived_at, c.created_at, c.updated_at`

// ListAssistantSessions 返回本人与自己小助手的会话（含已绑定任务的），最近更新的在前。
func (s Service) ListAssistantSessions(ctx context.Context, tx pgx.Tx, organizationID string, actor Actor) ([]AssistantSession, error) {
	if err := s.CheckActor(ctx, tx, organizationID, actor); err != nil {
		return nil, err
	}
	rows, err := tx.Query(ctx, `
		SELECT `+assistantSessionColumns+`
		  FROM openfox.conversations c
		  JOIN openfox.agents a ON a.organization_id = c.organization_id AND a.id = c.agent_id
		  JOIN openfox.spaces s ON s.organization_id = c.organization_id AND s.id = c.space_id
		 WHERE c.organization_id = openfox_private.current_organization_id()
		   AND c.owner_user_id = openfox_private.current_actor_id()
		   AND a.builtin_kind = 'ASSISTANT' AND a.owner_user_id = openfox_private.current_actor_id()
		   AND `+visibleConversationSQL+`
		 ORDER BY c.updated_at DESC, c.id DESC
		 LIMIT $2`, strings.ToUpper(string(actor.Role)), MaxAssistantSessions)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := make([]AssistantSession, 0)
	for rows.Next() {
		item, err := scanAssistantSession(rows)
		if err != nil {
			return nil, err
		}
		result = append(result, item)
	}
	return result, rows.Err()
}

// UpdateAssistantSession 重命名或归档 / 恢复本人的会话；只有会话所有者可以操作。
// 与 PATCH /conversations/{c} 同一实现（applySessionUpdate），返回小助手会话选择器的格式。
func (s Service) UpdateAssistantSession(ctx context.Context, tx pgx.Tx, organizationID, conversationID string, actor Actor, input SessionUpdate) (AssistantSession, error) {
	if err := s.applySessionUpdate(ctx, tx, organizationID, conversationID, actor,
		ConversationUpdate{Title: input.Title, Archived: input.Archived}); err != nil {
		return AssistantSession{}, err
	}
	item, err := scanAssistantSession(tx.QueryRow(ctx, `
		SELECT `+assistantSessionColumns+`
		  FROM openfox.conversations c
		 WHERE c.organization_id = openfox_private.current_organization_id() AND c.id = $1::uuid`, conversationID))
	if errors.Is(err, pgx.ErrNoRows) {
		return AssistantSession{}, ErrNotFound
	}
	return item, err
}

func scanAssistantSession(row interface{ Scan(...any) error }) (AssistantSession, error) {
	var item AssistantSession
	var version int64
	err := row.Scan(&item.ID, &item.SpaceID, &item.AgentID, &item.Title, &item.Lifecycle, &version,
		&item.ArchivedAt, &item.CreatedAt, &item.UpdatedAt)
	if err == nil {
		item.Version = uint64(version)
	}
	return item, err
}
