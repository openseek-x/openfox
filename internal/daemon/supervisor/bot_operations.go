package supervisor

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"strings"

	"openfox/internal/bots"
	"openfox/internal/membership"
)

var explicitBotCreate = regexp.MustCompile(`^(?:请(?:你|帮我)?|帮我)?(?:现在调用创建任务工具[，,]\s*)?在\s*[^，。！？；：\s「」“”]{1,80}?(?:中)?(?:实际)?(?:创建|新建|建立|新增)(?:一个|一条)?(?:任务|工单)[，,]\s*(?:任务)?标题(?:严格)?(?:是|为|[:：])\s*(.+)$`)
var explicitBotComment = regexp.MustCompile(`^(?:请(?:你|帮我)?|帮我)?在[^，。！？；：\s「」“”]{1,80}的任务\s+[a-zA-Z0-9_-]+-\d+\s*(?:中)?(?:实际)?(?:发表|添加|发布|追加)(?:一条)?评论[，,]\s*(?:评论内容(?:是|为)?|内容(?:是|为|[:：]))\s*[:：]?\s*(.*)$`)
var botFieldValue = regexp.MustCompile(`^(?:「([^」]*)」|“([^”]*)”|《([^》]*)》|"([^"]*)"|([^，,。！？；;\n]+))([。！？；;\n].*)?$`)
var botResultRequest = regexp.MustCompile(`^(?:创建后|完成后|提交后|然后|最后)?(?:请|告诉我|回复|返回|提交|实际提交|提供|给我)`)
var botCreateConfirmation = regexp.MustCompile(`^(?:只(?:创建|新建)(?:这一条|一个|一条)[，,]\s*)?(?:按写前确认流程)?(?:请)?等(?:待)?(?:我)?确认[。.]?$`)
var conditionalBotRequest = regexp.MustCompile(`(?i)不要|取消|不必|不准|禁止|别(?:发|建|创|删|提交)|如果|假设|示例|演示|模拟|如何|怎么|是否|[?？]|\b(if|example|simulate|don't|not|never|how)\b`)

func explicitBotValue(kind, prompt string) (string, bool) {
	pattern := explicitBotCreate
	if kind == bots.PostComment {
		pattern = explicitBotComment
	}
	match := pattern.FindStringSubmatch(strings.TrimSpace(prompt))
	if match == nil {
		return "", false
	}
	value := botFieldValue.FindStringSubmatch(match[1])
	if value == nil && kind == bots.CreateTask {
		if head, tail, ok := strings.Cut(match[1], "，"); ok && botCreateConfirmation.MatchString(strings.TrimSpace(tail)) {
			value = botFieldValue.FindStringSubmatch(head)
		}
	}
	if value == nil {
		field := strings.TrimSpace(match[1])
		missing := field == "" || strings.TrimLeft(field, "。！？；;") != field
		return "", kind == bots.PostComment && missing
	}
	tail := strings.TrimSpace(strings.TrimLeft(value[6], "。！？；;\n"))
	if tail != "" && !botResultRequest.MatchString(tail) && !(kind == bots.CreateTask && botCreateConfirmation.MatchString(tail)) {
		return "", false
	}
	return strings.TrimSpace(strings.Join(value[1:6], "")), true
}

func botTaskPrompt(run RunContext) string {
	field := "新任务的完整标题"
	if run.BotTaskOperation.Kind == bots.UpdateTask {
		return "仅回复收到。任务标题和版本由客户端从当前指令中核对，无需调用工具。"
	}
	if run.BotTaskOperation.Kind == bots.PostComment {
		field = "要发表的完整评论正文"
	}
	return "判断当前用户是否明确要求实际提交。如果是，只输出一个 JSON 对象，value 为从当前用户消息逐字提取的" + field +
		"，保留正文中的标点，去掉包裹引号和后续指令。例如 {\"value\":\"周报整理\"}。若用户要求演示、禁止执行、条件不明或缺少内容，输出 {}。不要使用其他工具。\n当前用户消息：\n" + run.Prompt
}

func (client *Client) submitBotTask(ctx context.Context, run RunContext, token, output string) (string, error) {
	target := run.BotTaskOperation
	if run.BotID == "" || !membership.ValidateUUID(run.OrganizationID) || !membership.ValidateUUID(target.SpaceID) || token == "" {
		return "", errors.New("missing bot execution context")
	}
	var args struct {
		Value string `json:"value"`
	}
	valueJSON := strings.TrimSpace(output)
	if strings.HasPrefix(valueJSON, "```json\n") && strings.HasSuffix(valueJSON, "\n```") {
		valueJSON = strings.TrimSuffix(strings.TrimPrefix(valueJSON, "```json\n"), "\n```")
	}
	prompt := strings.TrimSpace(run.Prompt)
	// 仅允许明确建单后的独立限定句，不能放宽取消建单、假设、评论或更新的检查。
	if target.Kind == bots.CreateTask {
		if head, ok := strings.CutSuffix(strings.TrimSuffix(prompt, "。"), "。不要修改当前任务"); ok {
			if value, matched := explicitBotValue(target.Kind, head); matched && value != "" {
				prompt = head
			}
		}
	}
	var version int64
	if conditionalBotRequest.MatchString(prompt) {
		return "未提交。请提供明确的任务操作指令。", nil
	}
	if target.Kind == bots.UpdateTask {
		_, title, v, ok := bots.TitleChange(prompt)
		if !ok {
			return "未提交。请明确任务编号、新标题和版本。", nil
		}
		args.Value, version = title, v
	} else if value, matched := explicitBotValue(target.Kind, prompt); matched {
		args.Value = value
	} else if json.Unmarshal([]byte(valueJSON), &args) != nil || !strings.Contains(run.Prompt, args.Value) {
		args.Value = ""
	}
	if strings.TrimSpace(args.Value) == "" {
		return "未提交。请明确要创建的任务标题或要发表的评论正文。", nil
	}
	path := "/v1/organizations/" + run.OrganizationID + "/spaces/" + target.SpaceID + "/tasks"
	method := http.MethodPost
	body := map[string]any{}
	switch target.Kind {
	case bots.CreateTask:
		body["title"] = args.Value
	case bots.UpdateTask:
		if !membership.ValidateUUID(target.TaskID) {
			return "", errors.New("invalid bot update target")
		}
		method = http.MethodPatch
		path += "/" + target.TaskID
		body["title"], body["version"] = args.Value, version
	case bots.PostComment:
		if !membership.ValidateUUID(target.TaskID) {
			return "", errors.New("invalid bot comment target")
		}
		path += "/" + target.TaskID + "/comments"
		body["body"], body["client_comment_id"] = args.Value, run.RunID
	default:
		return "", errors.New("invalid bot task operation")
	}
	encoded, err := json.Marshal(body)
	if err != nil {
		return "", err
	}
	var receipt struct {
		ID        string `json:"id"`
		DisplayID string `json:"display_id"`
	}
	headers := http.Header{"Idempotency-Key": []string{run.RunID}}
	err = client.send(ctx, method, path, token, encoded, true, &receipt, maxResponseBytes, headers)
	if IsAPIError(err, 409, "BOT_CONFIRMATION_REQUIRED") {
		return "请在 Bot 主页的「需要你」确认这次写入。", nil
	}
	if IsAPIError(err, 403, "") || IsAPIError(err, 404, "") {
		return bots.AccessDenied, nil
	}
	if err != nil {
		return "", err
	}
	if !membership.ValidateUUID(receipt.ID) {
		return "", errors.New("missing object in bot write receipt")
	}
	if target.Kind == bots.CreateTask {
		return "已创建任务 " + receipt.DisplayID + "（" + receipt.ID + "）。", nil
	}
	if target.Kind == bots.UpdateTask {
		if receipt.ID != target.TaskID {
			return "", errors.New("unexpected task in update receipt")
		}
		return "已更新任务 " + receipt.DisplayID + "（" + receipt.ID + "）。", nil
	}
	return "已发表评论，评论编号：" + receipt.ID + "。", nil
}
