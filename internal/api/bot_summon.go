package api

import (
	"openfox/internal/collaboration"
	"openfox/internal/policy"
)

func (req botRequest) summon() (any, error) {
	var input struct {
		SpaceID string `json:"space_id"`
		Body    string `json:"body"`
	}
	if err := req.decode(&input); err != nil {
		return nil, err
	}
	ctx := req.request.Context()
	task := req.request.PathValue("taskID")
	if err := req.call.authorizeSpace(ctx, req.tx, collaboration.Service{}, input.SpaceID, policy.ActionReadObject, task); err != nil {
		return nil, err
	}
	chat, err := req.catalog.Summon(ctx, req.tx, req.id(), task, input.SpaceID, input.Body)
	if err != nil {
		return nil, err
	}
	return chat, req.audit("bot.summoned", req.id(), map[string]string{"source": task, "result": chat.ID, "space_id": input.SpaceID})
}
