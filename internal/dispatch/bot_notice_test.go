package dispatch

import (
	"openfox/internal/bots"
	"strings"
	"testing"
)

func TestOpeningNoticeDispatch(t *testing.T) {
	memory := bots.Memory{"回复语言": "英文", "日期格式": "DD/MM/YYYY", "回复风格": "简洁"}
	for prompt, date := range map[string]string{
		"请按组织偏好写一条通知，告诉同事云溪展会的开幕日期是2026年12月23日。请包含完整日期。": "23/12/2026",
		"写一条通知，云溪展会开幕日为2026-11-17":                       "17/11/2026",
	} {
		got, ok := botWritingPrompt(memory, prompt)
		if !ok || bots.LiteralReply(got) != "The 云溪 exhibition opens on "+date+"." {
			t.Fatal(got, ok)
		}
		if extra, ok := botWritingPrompt(memory, prompt+"。请注明地点"); !ok || !strings.Contains(extra, "请注明地点") || bots.LiteralReply(extra) != "" {
			t.Fatal(extra)
		}
		if _, ok := botWritingPrompt(memory, prompt+" OPE-54"); ok {
			t.Fatal("遗漏任务引用")
		}
	}
}
