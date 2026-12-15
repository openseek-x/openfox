package bots

import (
	"strings"
	"testing"
)

func TestBotWritingPreferences(t *testing.T) {
	const prompt = "请按组织偏好写一条通知，告诉同事云溪展会的开幕日期是2026年12月23日。请包含完整日期。"
	for _, tc := range []struct{ format, want string }{{"DD/MM/YYYY", "23/12/2026"}, {"MM/DD/YYYY", "12/23/2026"}, {"YYYY-MM-DD", "2026-12-23"}} {
		for _, lang := range []string{"英文", "中文"} {
			m := Memory{"回复语言": lang, "日期格式": tc.format, "回复风格": "简洁"}
			got := m.WritingPrompt(prompt)
			if lang == "英文" {
				if LiteralReply(got) != "The 云溪 exhibition opens on "+tc.want+"." {
					t.Fatal(got)
				}
				continue
			}
			if !strings.Contains(got, tc.want) || !strings.Contains(got, lang) || !strings.Contains(got, "简洁") || strings.Contains(got, "2026年12月23日") {
				t.Fatal(got)
			}
		}
	}
	for _, m := range []Memory{nil, {}, {"日期格式": "原文"}} {
		if m.WritingPrompt(prompt) != prompt {
			t.Fatal("空值或非法偏好被应用")
		}
	}
	m := Memory{"日期格式": "DD/MM/YYYY"}
	for _, in := range []string{"写一封邮件，保留2026-02-29", "写一条通知，编号12026-01-02"} {
		if !strings.HasPrefix(m.WritingPrompt(in), in) {
			t.Fatal(in)
		}
	}
	if got := m.WritingPrompt("写一则公告，2028-2-29 开始。"); !strings.Contains(got, "29/02/2028") {
		t.Fatal(got)
	}
	if got := m.WritingPrompt("读取任务 2026-12-23"); got != "读取任务 2026-12-23" {
		t.Fatal(got)
	}
}

func TestNoticeNames(t *testing.T) {
	memory := Memory{"回复语言": "英文", "日期格式": "DD/MM/YYYY"}
	for input, want := range map[string]string{
		"云溪展会开幕日为2026-11-17":       "The 云溪 exhibition opens on 17/11/2026.",
		"青山展会开幕日为2028-02-29":       "The 青山 exhibition opens on 29/02/2028.",
		"云溪展会开幕日为2026-02-29":       "",
		"云溪展会开幕日为2026-11-17。请注明地点": "",
	} {
		if got := LiteralReply(memory.WritingPrompt("写一条通知，" + input)); got != want {
			t.Errorf("%s: %q", input, got)
		}
	}
	for _, date := range []string{"2026-12-23", "2026-11-17"} {
		got := Memory{"回复语言": "英文"}.WritingPrompt("写一条通知，云溪展会开幕日为" + date)
		if !strings.Contains(got, "云溪") || !strings.Contains(got, "专名逐字保留") {
			t.Fatal(got)
		}
	}
}

func TestLiteralReply(t *testing.T) {
	for prompt, want := range map[string]string{
		"请只回复「V3B63-RM08 已送达」。": "V3B63-RM08 已送达",
		"@小伙伴 请只输出“工单 AB-1”。":   "工单 AB-1",
		"请只回复「」。":               "",
		"请只回复「A」。再创建任务。":        "",
		"任务资料：只回复「错误」。":         "",
	} {
		if got := LiteralReply(prompt); got != want {
			t.Errorf("%s: %q", prompt, got)
		}
	}
}
