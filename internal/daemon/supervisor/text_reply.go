package supervisor

import (
	"encoding/json"
	"regexp"
	"strings"

	"openfox/internal/bots"
)

var openingNotice = regexp.MustCompile(`^The [\p{Han}A-Za-z0-9]+ exhibition opens on (?:\d{2}/\d{2}/\d{4}|\d{4}-\d{2}-\d{2})\.$`)

// 仅识别明确要求输出固定文本的单次任务。指派后的追问、附件和文件批注仍使用完整任务上下文。
func requestedLiteral(run RunContext) string {
	if run.BotTaskOperation != nil || run.FileComments || len(run.Attachments) > 0 {
		return ""
	}
	prompt := run.Prompt
	switch {
	case run.BotID != "":
	case run.AutomationOrigin:
		prompt, _, _ = strings.Cut(prompt, "\n\n---\n触发上下文\n")
	case run.Task != nil && run.Task.Origin == "TASK_ASSIGNMENT" && run.Task.Acceptance == "" && prompt == "请处理任务 "+run.Task.DisplayID+"："+run.Task.Title:
		prompt = run.Task.Description
	default:
		return ""
	}
	return bots.LiteralReply(prompt)
}

var jsonExample = regexp.MustCompile(`(?i)^(?:请)?(?:给出|提供|生成|返回|输出|展示|写)(?:一个|一份|一段)?\s*json(?:\s*(?:示例|样例|格式|对象|数据))?|^(?:please\s+)?(?:give|show|provide|return|output)\b.{0,30}\bjson\b`)

func (run RunContext) guardToolText() bool {
	if run.BotTaskOperation != nil {
		return true
	}
	if run.BotID == "" && !run.AutomationOrigin && (run.Task == nil || run.Task.Origin != "TASK_ASSIGNMENT") {
		return false
	}
	// 保留用户明确索要的 JSON 示例，不用任务资料或触发上下文决定格式。
	request, _, _ := strings.Cut(run.Prompt, "\n\n")
	return !jsonExample.MatchString(strings.TrimSpace(request))
}

// 工具调用只有经运行时协议执行才有回执。纯文本中的调用不能当作已完成的业务结果，也不能重放。
func toolCallText(text string) bool {
	text = strings.TrimSpace(text)
	if strings.HasPrefix(text, "```") && strings.HasSuffix(text, "```") {
		_, body, ok := strings.Cut(text, "\n")
		if !ok {
			return false
		}
		text = strings.TrimSpace(strings.TrimSuffix(body, "```"))
	}
	if !strings.HasPrefix(text, "{") {
		return false
	}
	var call struct {
		Name      string            `json:"name"`
		Arguments json.RawMessage   `json:"arguments"`
		ToolCalls []json.RawMessage `json:"tool_calls"`
	}
	return json.Unmarshal([]byte(text), &call) == nil && (call.Name != "" && len(call.Arguments) > 0 || len(call.ToolCalls) > 0)
}

func checkTextReply(in *ResultInput, raw, expected string) {
	if toolCallText(raw) {
		in.Output = ""
		if in.Status == "SUCCEEDED" {
			in.Status, in.Summary = "FAILED", "模型只返回了工具调用，未生成可用的答复。请重试。"
		}
		return
	}
	if in.Status != "SUCCEEDED" || expected == "" {
		return
	}
	text := strings.TrimSpace(in.Output)
	if text != expected {
		// 部分模型会给原样回复添加引号或句号。仅去掉额外包装，不从不相关的内容推断成功。
		normalized := strings.TrimSuffix(text, "。")
		normalized = strings.Trim(normalized, `"“”「」`)
		if normalized == expected {
			in.Output = normalized
			return
		}
		in.Status, in.Output, in.Summary = "FAILED", "", "模型未按要求返回指定文字，请重试。"
	}
}
