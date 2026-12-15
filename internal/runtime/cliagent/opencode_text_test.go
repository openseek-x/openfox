package cliagent

import (
	"testing"

	"openfox/internal/runtime"
)

func TestOpenCodeTextOnly(t *testing.T) {
	f := newFixture(t, NewOpenCode(""))
	f.set(scenario{Stdout: []string{ocEvent("text", map[string]any{"text": "收到"}), ocEvent("step_finish", map[string]any{"reason": "stop"})}})
	out := f.run(runtime.RunRequest{Prompt: "只回复「收到」。", TextOnly: true})
	if out.result.Status != runtime.StatusSucceeded || f.record().Permission != `{"*":"deny"}` {
		t.Fatalf("未按纯文字执行 %v %s", out.result.Status, f.record().Permission)
	}
}
