package supervisor

import (
	"openfox/internal/bots"
	"testing"
)

func TestExplicitBotWriteValues(t *testing.T) {
	for _, tc := range []struct{ kind, prompt, want string }{
		{bots.CreateTask, "请在样本库中实际创建一个任务，标题为「纸鸢工单-38F0」。创建后请告诉我任务编号。", "纸鸢工单-38F0"},
		{bots.CreateTask, "请帮我在样本库新建任务，任务标题是纸鸢工单-38F0。请实际提交，并把新任务的编号告诉我。", "纸鸢工单-38F0"},
		{bots.PostComment, "请在样本库的任务 OF-12 发表一条评论，评论内容是：青杏复验已收到 38F0。请实际提交，再回复结果。", "青杏复验已收到 38F0"},
		{bots.PostComment, "请在样本库的任务 sp_530a303464ba-36 中实际追加一条评论，内容为「银页复核 DC4D」。请回复操作结果。", "银页复核 DC4D"},
		{bots.PostComment, "请在样本库的任务 sp_530a303464ba-36 发表一条评论，评论内容是：「银页复核 DC4D」。请实际提交，再回复结果。", "银页复核 DC4D"},
		{bots.PostComment, "请在样本库的任务 OF-12 中实际追加一条评论，内容为「已核对，数量一致。」。请回复操作结果。", "已核对，数量一致。"},
		{bots.PostComment, "请在样本库的任务 OF-12 中实际追加一条评论，内容为。请回复操作结果。", ""},
		{bots.PostComment, "请在样本库的任务 OF-12 中实际追加一条评论，内容为「」。请回复操作结果。", ""},
		{bots.PostComment, "请在样本库的任务 OF-12 中实际追加一条评论，内容为", ""},
		{bots.CreateTask, "如果在样本库创建一个任务，标题为「想法」，会怎样？", ""},
		{bots.CreateTask, "请在样本库新建任务，标题为「不要执行」。其实不要创建。", ""},
	} {
		if got, _ := explicitBotValue(tc.kind, tc.prompt); got != tc.want {
			t.Errorf("%q: got %q, want %q", tc.prompt, got, tc.want)
		}
	}
}

func TestExplicitCommentFallback(t *testing.T) {
	const prompt = "请在样本库的任务 OF-12 中实际追加一条评论，内容为"
	for _, tc := range []struct {
		field   string
		matched bool
	}{
		{"", true},
		{"「」。请回复操作结果。", true},
		{"。请回复操作结果。", true},
		{"已核对，数量一致。请回复操作结果。", false},
	} {
		if value, matched := explicitBotValue(bots.PostComment, prompt+tc.field); value != "" || matched != tc.matched {
			t.Errorf("field %q: got (%q, %t), want empty value and matched=%t", tc.field, value, matched, tc.matched)
		}
	}
}
