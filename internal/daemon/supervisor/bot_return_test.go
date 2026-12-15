package supervisor

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"openfox/internal/bots"
)

func TestBotWriteScope(t *testing.T) {
	const id = "01943234-0cba-474e-afa1-49e576180210"
	const create = "请现在调用创建任务工具，在 A松月库3B63（SMA）新建一条任务，标题严格为「RW02-青瓦工单3B63」。只创建这一条，按写前确认流程等我确认。不要修改当前任务。"
	const update = "请把 A松月库3B63 中 SMA-6 的标题改为「V3B63-更新验证-冬青」，按当前版本 5 提交更新，等我确认。"
	for _, tt := range []struct{ kind, prompt, method, title string }{
		{bots.CreateTask, create, "POST", "RW02-青瓦工单3B63"},
		{bots.CreateTask, "请在松月库新建任务，标题为「白露工单」，等待确认。", "POST", "白露工单"},
		{bots.CreateTask, "请在样本库新建任务，标题为「新建」。不要修改当前任务。", "POST", "新建"},
		{bots.CreateTask, "请在样本库新建任务，标题为「新建」。不要修改当前任务。不要创建。", "", ""},
		{bots.CreateTask, "不要修改当前任务。不要创建新任务，标题为「新建」。", "", ""},
		{bots.CreateTask, "如果在样本库创建任务，标题为「例子」。不要修改当前任务。", "", ""},
		{bots.CreateTask, "请在样本库新建任务，标题为「新建」。不要修改当前任务，取消创建。", "", ""},
		{bots.PostComment, "请在样本库的任务 OF-1 追加评论，内容为「新建」。不要修改当前任务。", "", ""},
		{"task.update", update, "PATCH", "V3B63-更新验证-冬青"},
		{"task.update", "请把 SMA-6 的标题改为「A」。不要修改当前任务。", "", ""},
		{"task.update", "请把 SMA-6 的标题改为「A」，按当前版本 0 提交更新。", "", ""},
	} {
		t.Run(tt.prompt, func(t *testing.T) {
			calls := 0
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				calls++
				var body struct {
					Title   string
					Version int
				}
				path := "/v1/organizations/" + id + "/spaces/" + id + "/tasks"
				if tt.method == "PATCH" {
					path += "/" + id
				}
				if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Title != tt.title || (tt.method == "PATCH" && body.Version != 5) || r.Method != tt.method || r.URL.Path != path || r.Header.Get("Idempotency-Key") != id {
					t.Errorf("unexpected %s %s %+v", r.Method, r.URL.Path, body)
				}
				w.Header().Set("Content-Type", "application/json")
				_ = json.NewEncoder(w).Encode(map[string]string{"id": id, "display_id": "SMA-6"})
			}))
			defer server.Close()
			c := Client{BaseURL: server.URL}
			run := RunContext{OrganizationID: id, BotID: id, RunID: id, Prompt: tt.prompt, BotTaskOperation: &bots.TaskOperation{Kind: tt.kind, SpaceID: id, TaskID: id}}
			out, err := c.submitBotTask(context.Background(), run, "test", `{"name":"todowrite","arguments":{}}`)
			if err != nil || (tt.method != "" && calls != 1) || (tt.method == "" && calls != 0) {
				t.Errorf("calls=%d output=%s err=%v", calls, out, err)
			}
		})
	}
}
