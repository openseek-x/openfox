package bots

import (
	"regexp"
	"strconv"
	"strings"
)

const (
	UpdateTask  = "task.update"
	CreateTask  = "task.create"
	PostComment = "task.comment"
	DeleteTask  = "task.delete"
)

type TaskOperation struct {
	Kind    string `json:"kind"`
	SpaceID string `json:"space_id"`
	TaskID  string `json:"task_id,omitempty"`
}

// 仅接受单个明确目标、带引号的新标题和用户指定的正版本。不能用最新版本代替用户看到的版本。
var titleChange = regexp.MustCompile(`^(?:请)?(?:把|将)\s*(?:[^，,。！？；;「」\s]{1,80}\s*中\s*)?(?:任务\s*)?([a-zA-Z0-9_][-a-zA-Z0-9_]*-\d+)\s*的标题(?:改为|修改为|更新为)\s*(?:「([^「」\n]+)」|“([^“”\n]+)”)[，,]\s*按(?:当前)?版本\s*([1-9][0-9]*)\s*提交更新(?:[，,]\s*等我确认)?[。.]?$`)

func TitleChange(prompt string) (reference, title string, version int64, ok bool) {
	m := titleChange.FindStringSubmatch(strings.TrimSpace(prompt))
	if m == nil {
		return "", "", 0, false
	}
	title = strings.TrimSpace(m[2] + m[3])
	version, err := strconv.ParseInt(m[4], 10, 64)
	return m[1], title, version, err == nil && title != ""
}
