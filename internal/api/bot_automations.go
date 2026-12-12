package api

import (
	"github.com/jackc/pgx/v5"
	"openfox/internal/automations"
	"openfox/internal/bots"
)

func (req botRequest) listBotAutomations() (any, error) {
	if err := req.catalog.AuthorizeUse(req.request.Context(), req.tx, req.id(), false); err != nil {
		return nil, err
	}
	autos, err := automations.ListBot(req.request.Context(), req.tx, req.catalog, req.id())
	return map[string]any{"automations": autos}, err
}
func (req botRequest) createBotAutomation() (any, error) {
	var in automations.BotAutomation
	if err := req.decode(&in); err != nil {
		return nil, err
	}
	id, err := (automations.Service{}).CreateBot(req.request.Context(), req.tx, req.catalog, req.id(), in)
	if err != nil {
		return nil, err
	}
	return map[string]string{"id": id}, req.audit("bot.automation_created", req.id(), map[string]string{"result": id})
}
func (req botRequest) toggleBotAutomation() (any, error) {
	var input struct {
		Enabled *bool `json:"enabled"`
	}
	if err := req.decode(&input); err != nil || input.Enabled == nil {
		return nil, bots.ErrInvalid
	}
	ctx := req.request.Context()
	if *input.Enabled {
		if err := req.catalog.AuthorizeUse(ctx, req.tx, req.id(), true); err != nil {
			return nil, err
		}
	}
	tag, err := req.tx.Exec(ctx, `UPDATE openfox.automations SET enabled=$5,version=version+1,updated_at=clock_timestamp() WHERE organization_id=$1 AND assignee_kind='BOT' AND assignee_id=$2 AND created_by=$3 AND id=$4
        AND (NOT $5 OR EXISTS (SELECT FROM openfox.automation_triggers t
          WHERE t.organization_id=$1 AND t.automation_id=$4 AND t.enabled))`, req.catalog.OrganizationID, req.id(), req.catalog.UserID, req.request.PathValue("automationID"), *input.Enabled)
	if err != nil {
		return nil, err
	}
	if tag.RowsAffected() != 1 {
		return nil, pgx.ErrNoRows
	}
	return nil, req.audit("bot.automation_updated", req.id(), map[string]string{"result": req.request.PathValue("automationID")})
}

type botTemplate struct {
	Name         string                    `json:"name"`
	Instructions string                    `json:"instructions"`
	Recommended  automations.BotAutomation `json:"recommended_automation"`
}

func (req botRequest) templates() (any, error) {
	entries := []botTemplate{
		{Name: "组织助手", Instructions: "协助成员处理组织内的任务和日常协作。"},
		{Name: "知识问答", Instructions: "根据有权访问的资料回答问题，指出依据。"},
		{Name: "日报播报", Instructions: "按日汇总获准访问的任务进展与待办事项。"},
	}
	prompts := []string{"提醒我检查今天的待办。", "整理需要跟进的知识问题。", "汇总今天的任务进展。"}
	for i := range entries {
		entries[i].Recommended = automations.BotAutomation{Title: entries[i].Name + "每日提醒", Prompt: prompts[i], Kind: "schedule", Target: "main", Config: automations.TriggerConfig{Schedule: &automations.Schedule{Frequency: "daily", Time: "17:00", Timezone: "Asia/Shanghai"}}}
	}
	return map[string]any{"templates": entries}, nil
}

func (req botRequest) botAutomationRuns() (any, error) {
	runs, err := automations.BotRuns(req.request.Context(), req.tx, req.catalog, req.id(), req.request.PathValue("automationID"))
	return map[string]any{"runs": runs}, err
}
