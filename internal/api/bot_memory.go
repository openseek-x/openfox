package api

import (
	"net/http"
	"openfox/internal/bots"
)

func (req botRequest) memory() (any, error) {
	return req.catalog.Memory(req.request.Context(), req.tx, req.id())
}
func (req botRequest) setMemory() (any, error) {
	m := bots.Memory{}
	if req.request.Method == http.MethodPut {
		if err := req.decode(&m); err != nil {
			return nil, err
		}
	}
	if err := req.catalog.SetMemory(req.request.Context(), req.tx, req.id(), m); err != nil {
		return nil, err
	}
	return nil, req.audit("bot.memory_changed", req.id(), nil)
}
