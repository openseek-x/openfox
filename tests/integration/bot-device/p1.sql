\set ON_ERROR_STOP on
-- 在 P1 的表结构中预置 WP11 空间 Agent 的原规则。P2 启动后只发真实评论，不再补建规则。
BEGIN;
WITH original AS (
    INSERT INTO openfox.automations
        (organization_id, id, space_id, title, prompt, assignee_kind, assignee_id, created_by)
    SELECT organization_id, '54000000-0000-4000-8000-000000000011', space_id, 'P1 评论回执',
           '请只回复「P1-海棠 已收到」。', 'AGENT', id, owner_user_id
      FROM openfox.agents WHERE id = '00000000-0000-0000-0000-0000000001a8'
    RETURNING organization_id, space_id, id
)
INSERT INTO openfox.automation_triggers (organization_id, automation_id, space_id, kind, config)
SELECT organization_id, id, space_id, 'comment', '{"contains":"P1-海棠事件"}' FROM original;
COMMIT;
