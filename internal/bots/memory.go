package bots

import (
	"context"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5"
)

// 只保存预定义的偏好值，拒绝将任意消息或模型输出作为组织记忆。
var preferences = map[string][]string{
	"回复语言": {"中文", "英文"},
	"日期格式": {"YYYY-MM-DD", "DD/MM/YYYY", "MM/DD/YYYY"},
	"回复风格": {"简洁", "详细"},
}

type Memory map[string]string

func (m Memory) Valid() bool {
	if m == nil {
		return false
	}
	for k, v := range m {
		if !slices.Contains(preferences[k], v) {
			return false
		}
	}
	return true
}

// PreferenceRequest 只接受单独发送的显式偏好。第二个返回值区分非法声明和普通对话。
func PreferenceRequest(body string) (Memory, bool) {
	text := strings.TrimPrefix(strings.TrimSpace(body), "请")
	value, ok := strings.CutPrefix(text, "记住组织偏好")
	if !ok || (!strings.HasPrefix(value, "：") && !strings.HasPrefix(value, ":")) {
		return nil, false
	}
	value = strings.TrimSuffix(strings.TrimPrefix(strings.TrimPrefix(value, "："), ":"), "。")
	key, choice, ok := strings.Cut(value, "=")
	if !ok {
		key, choice, ok = strings.Cut(value, "为")
	}
	m := Memory{strings.TrimSpace(key): strings.TrimSpace(choice)}
	if !ok || !m.Valid() {
		return nil, true
	}
	return m, true
}

// Instructions 按本轮数据库快照生成行为指令，不把历史对话或任意文本当作组织偏好。
func (m Memory) Instructions() string {
	if !m.Valid() || len(m) == 0 {
		return ""
	}
	var parts []string
	if lang := m["回复语言"]; lang != "" {
		parts = append(parts, "请用"+lang+"回答")
	}
	if format := m["日期格式"]; format != "" {
		parts = append(parts, "日期请使用 "+format+" 格式")
	}
	if style := m["回复风格"]; style != "" {
		parts = append(parts, "回复风格请保持"+style)
	}
	return "组织偏好：" + strings.Join(parts, "，") + "。"
}

func (c Catalog) Memory(ctx context.Context, tx pgx.Tx, id string) (Memory, error) {
	if !c.Admin {
		return nil, ErrForbidden
	}
	var m Memory
	err := tx.QueryRow(ctx, `SELECT memory FROM openfox.bots WHERE organization_id=$1 AND id=$2 AND deleted_at IS NULL`, c.OrganizationID, id).Scan(&m)
	return m, err
}

func (c Catalog) SetMemory(ctx context.Context, tx pgx.Tx, id string, m Memory) error {
	if !m.Valid() {
		return ErrInvalid
	}
	if err := c.lockBot(ctx, tx, id); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `UPDATE openfox.bots SET memory=$3,updated_at=clock_timestamp() WHERE organization_id=$1 AND id=$2`, c.OrganizationID, id, m)
	return err
}
