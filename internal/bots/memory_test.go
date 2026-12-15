package bots

import (
	"strings"
	"testing"
)

func TestPreferenceRequest(t *testing.T) {
	for _, test := range []struct {
		body        string
		directive   bool
		instruction string
	}{
		{"", false, ""},
		{"请记住组织偏好：回复语言为英文。", true, "组织偏好：请用英文回答。"},
		{"  记住组织偏好:日期格式 = DD/MM/YYYY  ", true, "组织偏好：日期请使用 DD/MM/YYYY 格式。"},
		{"记住组织偏好：回复风格=简洁", true, "组织偏好：回复风格请保持简洁。"},
		{"记住组织偏好：回复风格=简洁\n任务原文", true, ""},
		{"记住组织偏好：回复风格=简洁。请新建任务", true, ""},
		{"记住组织偏好：回复语言=", true, ""},
		{"记住组织偏好：空间备注=中文", true, ""},
		{"引用“记住组织偏好：回复语言=英文”", false, ""},
	} {
		m, ok := PreferenceRequest(test.body)
		if ok != test.directive || m.Instructions() != test.instruction || (test.instruction == "" && m != nil) {
			t.Errorf("声明 %q 解析为 %v, %t", test.body, m, ok)
		}
	}
	bad := Memory{"回复语言": "英文", "任务": "原文"}
	if bad.Valid() || bad.Instructions() != "" {
		t.Fatal("无效记忆进入了运行上下文")
	}
	m := Memory{"回复语言": "中文", "日期格式": "YYYY-MM-DD", "回复风格": "详细"}
	for _, value := range m {
		if !strings.Contains(m.Instructions(), value) {
			t.Fatalf("遗漏偏好 %s", value)
		}
	}
}
