package conversations

import (
	"strings"
	"testing"
)

func TestSplitAssistantReplyHighRiskConfirmation(t *testing.T) {
	raw := "即将删除该任务，请确认：\n\n```openfox-action\n{\"action\":\"delete_task\",\"confirmation\":{\"space_id\":\"11111111-1111-4111-8111-111111111111\",\"target_id\":\"22222222-2222-4222-8222-222222222222\",\"identifier\":\"OPE-40\",\"name\":\"测试任务\",\"summary\":\"删除任务 OPE-40\",\"impact\":\"任务将移入回收站\"}}\n```"
	text, proposal := SplitAssistantReply(raw)
	if text != "即将删除该任务，请确认：" {
		t.Fatalf("unexpected text: %q", text)
	}
	if proposal == nil {
		t.Fatal("expected proposal")
	}
	if proposal.Action != ActionDeleteTask || proposal.Risk != "high" || proposal.Status != ProposalPending {
		t.Fatalf("unexpected proposal header: %+v", proposal)
	}
	if proposal.Confirmation == nil || proposal.Confirmation.TargetID != "22222222-2222-4222-8222-222222222222" || proposal.Confirmation.Identifier != "OPE-40" {
		t.Fatalf("unexpected confirmation: %+v", proposal.Confirmation)
	}

	// 非法 target_id 应被拒绝并保留原正文。
	invalid := "```openfox-action\n{\"action\":\"delete_task\",\"confirmation\":{\"target_id\":\"not-a-uuid\",\"name\":\"bad\"}}\n```"
	gotText, gotProposal := SplitAssistantReply(invalid)
	if gotProposal != nil || !strings.Contains(gotText, "not-a-uuid") {
		t.Fatalf("expected invalid confirmation to be ignored, got proposal=%+v", gotProposal)
	}

	// 常规创建动作（create_agent / create_task）不再生成内联表单草稿卡。
	for _, legacy := range []string{
		"```openfox-action\n{\"action\":\"create_agent\",\"agent\":{\"name\":\"代码审查助手\"}}\n```",
		"```openfox-action\n{\"action\":\"create_task\",\"task\":{\"title\":\"整理周报\"}}\n```",
	} {
		gotText, gotProposal := SplitAssistantReply(legacy)
		if gotProposal != nil || gotText != legacy {
			t.Fatalf("expected non-high-risk block to be ignored, got proposal=%+v text=%q", gotProposal, gotText)
		}
	}
}

func TestExecutedSummaryText(t *testing.T) {
	multi := ExecutedSummaryText(ExecutedPayload{
		Action: "create_task",
		Actions: []ExecutedAction{
			{Action: "create_task", ResourceType: "task", ResourceID: "1", Name: "A"},
			{Action: "create_task", ResourceType: "task", ResourceID: "2", Name: "B"},
		},
	})
	if multi != "已执行 2 项操作" {
		t.Fatalf("unexpected multi summary: %q", multi)
	}
	single := ExecutedSummaryText(ExecutedPayload{Action: ActionArchiveAgent, Name: "审查助手"})
	if single != "已归档 Agent：审查助手" {
		t.Fatalf("unexpected single summary: %q", single)
	}
}
