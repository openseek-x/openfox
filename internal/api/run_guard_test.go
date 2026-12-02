package api

import (
	"net/http"
	"testing"
)

func TestCheckRunTokenRoutePolicy(t *testing.T) {
	cases := []struct {
		name   string
		method string
		path   string
		want   string // 空串表示放行
	}{
		// 允许的只读与常规中风险操作
		{"read devices", http.MethodGet, "/v1/organizations/o1/devices", ""},
		{"create agent", http.MethodPost, "/v1/organizations/o1/spaces/s1/agents", ""},
		{"update agent", http.MethodPatch, "/v1/organizations/o1/spaces/s1/agents/a1", ""},
		{"create task", http.MethodPost, "/v1/organizations/o1/spaces/s1/tasks", ""},
		{"update task", http.MethodPatch, "/v1/organizations/o1/spaces/s1/tasks/t1", ""},
		{"create iteration", http.MethodPost, "/v1/organizations/o1/spaces/s1/iterations", ""},
		{"start iteration", http.MethodPost, "/v1/organizations/o1/spaces/s1/iterations/i1/start", ""},
		{"create automation", http.MethodPost, "/v1/organizations/o1/spaces/s1/automations", ""},
		{"run automation", http.MethodPost, "/v1/organizations/o1/spaces/s1/automations/au1/run", ""},
		{"list members", http.MethodGet, "/v1/organizations/o1/members", ""},
		// 高风险可确认操作：CONFIRMATION_REQUIRED
		{"delete task", http.MethodDelete, "/v1/organizations/o1/spaces/s1/tasks/t1", "CONFIRMATION_REQUIRED"},
		{"complete iteration", http.MethodPost, "/v1/organizations/o1/spaces/s1/iterations/i1/complete", "CONFIRMATION_REQUIRED"},
		{"delete iteration", http.MethodDelete, "/v1/organizations/o1/spaces/s1/iterations/i1", "CONFIRMATION_REQUIRED"},
		{"delete automation", http.MethodDelete, "/v1/organizations/o1/spaces/s1/automations/au1", "CONFIRMATION_REQUIRED"},
		// 控制面极高危：RUN_TOKEN_FORBIDDEN
		{"list tokens", http.MethodGet, "/v1/me/tokens", "RUN_TOKEN_FORBIDDEN"},
		{"create token", http.MethodPost, "/v1/me/tokens", "RUN_TOKEN_FORBIDDEN"},
		{"delete space", http.MethodDelete, "/v1/organizations/o1/spaces/s1", "RUN_TOKEN_FORBIDDEN"},
		{"retire space", http.MethodPost, "/v1/organizations/o1/spaces/s1/retire", "RUN_TOKEN_FORBIDDEN"},
		{"remove device", http.MethodDelete, "/v1/organizations/o1/devices/d1", "RUN_TOKEN_FORBIDDEN"},
		{"unbind device", http.MethodPost, "/v1/organizations/o1/devices/d1/unbind-agents", "RUN_TOKEN_FORBIDDEN"},
		{"change member role", http.MethodPatch, "/v1/organizations/o1/members/u1", "RUN_TOKEN_FORBIDDEN"},
		{"create invite", http.MethodPost, "/v1/organizations/o1/invites", "RUN_TOKEN_FORBIDDEN"},
		{"webhook signing secret", http.MethodGet, "/v1/organizations/o1/spaces/s1/automations/au1/triggers/tr1/signing-secret", "RUN_TOKEN_FORBIDDEN"},
		{"webhook url rotate", http.MethodPost, "/v1/organizations/o1/spaces/s1/automations/au1/triggers/tr1/webhook-url", "RUN_TOKEN_FORBIDDEN"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			decision := checkRunTokenRoutePolicy(tc.method, tc.path)
			got := ""
			if decision != nil {
				got = decision.code
			}
			if got != tc.want {
				t.Fatalf("%s %s => got %q, want %q", tc.method, tc.path, got, tc.want)
			}
		})
	}
}
