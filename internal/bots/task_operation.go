package bots

const (
	CreateTask  = "task.create"
	PostComment = "task.comment"
	DeleteTask  = "task.delete"
)

type TaskOperation struct {
	Kind    string `json:"kind"`
	SpaceID string `json:"space_id"`
	TaskID  string `json:"task_id,omitempty"`
}
