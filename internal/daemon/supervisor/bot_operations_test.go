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
		{bots.CreateTask, "如果在样本库创建一个任务，标题为「想法」，会怎样？", ""},
		{bots.CreateTask, "请在样本库新建任务，标题为「不要执行」。其实不要创建。", ""},
	} {
		if got := explicitBotValue(tc.kind, tc.prompt); got != tc.want {
			t.Errorf("%q: got %q, want %q", tc.prompt, got, tc.want)
		}
	}
}
