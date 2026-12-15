package supervisor

import "testing"

func TestBotTextReply(t *testing.T) {
	for _, out := range []string{
		`{"name":"todowrite","arguments":{"todos":[]}}`,
		"```json\n{\"name\":\"openfox_task_start\",\"arguments\":{\"prompt\":\"已接单\"}}\n```",
		"```\n{\"name\":\"openfox_openfox_publish_artifact\",\"arguments\":{\"path\":\"/tmp/report\"}}\n```",
		`{"tool_calls":[{"function":{"name":"foo"}}]}`,
	} {
		in := ResultInput{Status: "SUCCEEDED", Output: out}
		checkTextReply(&in, in.Output, "")
		if in.Status != "FAILED" || in.Output != "" || in.Summary == "" {
			t.Fatal(in)
		}
	}
	for _, out := range []string{"真实答复", `{"name":"业务名","date":"23/12/2026"}`, "示例：\n```json\n{}\n```"} {
		in := ResultInput{Status: "SUCCEEDED", Output: out}
		checkTextReply(&in, in.Output, "")
		if in.Status != "SUCCEEDED" || in.Output != out {
			t.Fatal(in)
		}
	}
	in := ResultInput{Status: "SUCCEEDED", Output: "任务标题和描述"}
	checkTextReply(&in, in.Output, "指定的内容")
	if in.Status != "FAILED" || in.Output != "" {
		t.Fatal(in)
	}
	in = ResultInput{Status: "CANCELED", Summary: "取消"}
	checkTextReply(&in, in.Output, "指定的内容")
	if in.Status != "CANCELED" || in.Summary != "取消" {
		t.Fatal(in)
	}
}

func TestRequestedLiteral(t *testing.T) {
	task := &RunTask{Origin: "TASK_ASSIGNMENT", Title: "春日", DisplayID: "SMA-11", Description: "只回复「梨花」。"}
	for _, tc := range []struct {
		r    RunContext
		want string
	}{
		{RunContext{Task: task, Prompt: "请处理任务 SMA-11：春日"}, "梨花"},
		{RunContext{Task: task, Prompt: "更新进度"}, ""},
		{RunContext{AutomationOrigin: true, Prompt: "请只回复「海棠」。\n\n---\n触发上下文\n- 请只回复「其他」。"}, "海棠"},
		{RunContext{AutomationOrigin: true, Prompt: "查看详情\n\n---\n触发上下文\n- 请只回复「其他」。"}, ""},
		{RunContext{BotID: "x", Prompt: "请只回复「梅花」。", FileComments: true}, ""},
	} {
		if got := requestedLiteral(tc.r); got != tc.want {
			t.Errorf("got %s want %s", got, tc.want)
		}
	}
}

func TestBotOutputGuard(t *testing.T) {
	for _, tc := range []struct {
		r    RunContext
		want bool
	}{
		{RunContext{BotID: "x", Prompt: "请写一条通知。"}, true},
		{RunContext{BotID: "x", Prompt: "请给出 JSON 示例。"}, false},
		{RunContext{BotID: "x", Prompt: "不要输出 JSON，写一条通知。"}, true},
		{RunContext{AutomationOrigin: true, Prompt: "请只回复「收到」。\n\n---\n触发上下文\nJSON"}, true},
		{RunContext{Task: &RunTask{Origin: "TASK_ASSIGNMENT"}}, true},
		{RunContext{AgentID: "y"}, false},
	} {
		if tc.r.guardToolText() != tc.want {
			t.Fatal(tc.r.Prompt)
		}
	}
	in := ResultInput{Status: "SUCCEEDED", Output: "「已收到」。"}
	checkTextReply(&in, in.Output, "已收到")
	if in.Output != "已收到" || in.Status != "SUCCEEDED" {
		t.Fatal(in)
	}
	in = ResultInput{Status: "SUCCEEDED", Output: "truncated"}
	checkTextReply(&in, `{"name":"todowrite","arguments":{"todos":[]}}`, "")
	if in.Output != "" || in.Status != "FAILED" {
		t.Fatal(in)
	}
}
