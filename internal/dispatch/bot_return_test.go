package dispatch

import "testing"

func TestBotTitleChangeIntent(t *testing.T) {
	for _, tc := range []struct{ prompt, want string }{
		{"请把 A松月库3B63 中 SMA-6 的标题改为「V3B63-更新验证-冬青」，按当前版本 5 提交更新，等我确认。", "task.update"},
		{"请把 SMA-6 的标题改为「V3B63-更新验证-冬青」，按当前版本 0 提交更新。", ""},
		{"请把 SMA-6 的标题改为「例子」，按当前版本 2 提交更新。不要修改当前任务。", ""},
		{"请在样本库新建任务，标题为「更新验证」。不要修改当前任务。", "task.create"},
		{"查询 SMA-6 的标题，按当前版本 5 提交更新。", ""},
	} {
		if got := botRequestedWrite(tc.prompt); got != tc.want {
			t.Errorf("%s: got %s, want %s", tc.prompt, got, tc.want)
		}
	}
}
