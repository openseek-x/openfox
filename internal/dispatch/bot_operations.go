package dispatch

import (
	"context"
	"errors"
	"regexp"

	"github.com/jackc/pgx/v5"
	"openfox/internal/bots"
	"openfox/internal/collaboration"
)

var botCreateRequest = regexp.MustCompile(`(?i)(创建|新建|建立|新增).{0,12}(任务|工单)|\b(create|add)\b.{0,25}\b(task|ticket)\b`)
var botCommentRequest = regexp.MustCompile(`(?i)(发表|添加|发布|追加|回复|留下|发|写).{0,6}(评论|留言)|\b(post|add|leave)\b.{0,20}\bcomment\b|\bcomment on\b`)
var botDeleteRequest = regexp.MustCompile(`(?i)(删除|移除).{0,8}(任务|工单)|\b(delete|remove)\b.{0,25}\b(task|ticket)\b`)

var forbidCreation = regexp.MustCompile(`(?:不要|禁止|不允许|无需|请勿)\s*(?:实际)?(?:创建|新建|建立|新增)`)

func botRequestedWrite(prompt string) string {
	if _, _, _, ok := bots.TitleChange(prompt); ok {
		return bots.UpdateTask
	}
	switch {
	case botDeleteRequest.MatchString(prompt):
		return bots.DeleteTask
	case botCommentRequest.MatchString(prompt):
		return bots.PostComment
	case botCreateRequest.MatchString(prompt):
		return bots.CreateTask
	}
	return ""
}

func bindBotTaskOperation(ctx context.Context, tx pgx.Tx, run dispatchRun, kind string, result *RunContext) error {
	prompt := result.Prompt
	result.History = nil
	var prefix string
	var number int64
	if kind != bots.CreateTask {
		refs := botDisplayReference.FindAllString(prompt, 2)
		if kind == bots.UpdateTask {
			// 标题中的编号是内容，不是操作目标。
			ref, _, _, ok := bots.TitleChange(prompt)
			if !ok {
				return ErrInvalidRequest
			}
			refs = []string{ref}
		}
		if len(refs) != 1 {
			result.Prompt = "请用户提供一个明确的任务编号。"
			return nil
		}
		var ok bool
		prefix, number, ok = collaboration.SplitDisplayID(refs[0])
		if !ok {
			result.Prompt = "请用户提供有效的任务编号。"
			return nil
		}
	}
	rows, err := tx.Query(ctx, `SELECT id::text FROM openfox.spaces WHERE organization_id=$1 AND deleted_at IS NULL
		AND (strpos(lower($2),lower(name))>0 OR ($3<>'' AND lower(prefix)=lower($3))) ORDER BY id LIMIT 2`,
		run.OrganizationID, prompt, prefix)
	if err != nil {
		return err
	}
	spaces, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return err
	}
	if len(spaces) != 1 {
		result.Prompt = "请用户明确一个目标空间及对应任务。"
		return nil
	}
	target := &bots.TaskOperation{Kind: kind, SpaceID: spaces[0]}
	deny := func() error {
		result.Prompt = "请仅回复：" + bots.AccessDenied
		return bots.RecordAccess(ctx, tx, run.ID, target.SpaceID, "denied", kind, target.TaskID)
	}
	allowed, err := bots.AudienceCanRead(ctx, tx, run.ID, target.SpaceID)
	if err != nil {
		return err
	}
	if !allowed {
		return deny()
	}
	if kind != bots.CreateTask {
		err := tx.QueryRow(ctx, `SELECT t.id::text FROM openfox.tasks t JOIN openfox.spaces s ON s.organization_id=t.organization_id AND s.id=t.space_id
			WHERE t.organization_id=$1 AND t.space_id=$2 AND lower(s.prefix)=lower($3) AND t.sequence=$4 AND t.deleted_at IS NULL`,
			run.OrganizationID, target.SpaceID, prefix, number).Scan(&target.TaskID)
		if errors.Is(err, pgx.ErrNoRows) {
			return deny()
		}
		if err != nil {
			return err
		}
	}
	if kind == bots.DeleteTask {
		return deny()
	}
	result.BotTaskOperation = target
	return nil
}
