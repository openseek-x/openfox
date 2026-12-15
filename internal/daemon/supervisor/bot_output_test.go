package supervisor

import (
	"strings"
	"testing"

	"openfox/internal/runtime"
)

// 通过完整监督流程回放设备返回的裸工具调用。调用参数不得出现在任何终答事件中。
func TestBotToolTextNeverBecomesResult(t *testing.T) {
	const raw = `{"name":"todowrite","arguments":{"todos":[{"content":"内部参数"}]}}`
	center := newCenter()
	center.extend = func(run *RunContext) {
		run.BotID = testOrg
		run.AgentID = ""
		run.ActorID = "00000000-0000-0000-0000-000000000001"
		run.SpaceID = ""
		run.History = nil
		run.Prompt = "请按组织偏好写一条通知，包含完整日期。"
	}
	adapter := &fakeAdapter{tools: true, output: raw}
	adapter.onStart = func(req runtime.RunRequest) {
		if !req.TextOnly || len(req.Tools) > 0 || req.ToolCall != nil || req.ArtifactDirectory != "" {
			t.Error("纯文本请求仍有工具")
		}
		req.RecordOutput("reply", "", raw)
	}
	newHarness(t, center, adapter, "")
	waitFor(t, "result upload", func() bool { return len(center.snapshot().results) == 1 })
	snapshot := center.snapshot()
	center.mu.Lock()
	calls := len(center.toolRequests)
	center.mu.Unlock()
	if calls > 0 {
		t.Fatalf("未授权的工具重放 %d", calls)
	}
	got := snapshot.results[0]
	if got.Status != "FAILED" || got.Output != "" || !strings.Contains(got.Summary, "工具调用") || len(snapshot.artifactUploads) != 0 {
		t.Fatalf("意外的回执 %+v", got)
	}
	for _, event := range snapshot.accepted {
		if strings.Contains(string(event.Payload), "内部参数") {
			t.Fatalf("调用进入事件 %s", event.Payload)
		}
	}
}
