-- OPE-40「助手对话卡片重构与 Agent 通过 CLI 自主完成操作」：
-- 仅扩展（expand-only），不改写已有数据：
--   - runs.execution_token_hash：单次 Run 运行期短生命周期 CLI 令牌的 SHA-256 哈希；
--     在 Start 授予 RUNNING 租约时写入，Run 进入终态或租约过期后自动失效。
--   - run_action_receipts：服务端记录的 Run 真实写操作回执（租户 RLS 隔离），
--     用于 Run 成功结束时自动生成可信的 ACTION_EXECUTED 结果摘要卡，避免依赖模型自行输出 JSON。
--   - openfox_private.authenticate_run_execution_token：按令牌哈希校验 Run 是否处于 RUNNING 且租约有效、
--     发起人账号与组织成员资格均为 ACTIVE，返回 Run 作用域与发起人 ID。
-- 锁：runs 新增可空列与 CHECK / 部分唯一索引；run_action_receipts 为新表。
-- 回滚：应用回退后新列、新表与函数闲置即可，不影响旧版本运行。

SET ROLE openfox_migrator;

ALTER TABLE openfox.runs
    ADD COLUMN execution_token_hash bytea,
    ADD CONSTRAINT runs_execution_token_hash_length
        CHECK (execution_token_hash IS NULL OR octet_length(execution_token_hash) = 32);

CREATE UNIQUE INDEX runs_execution_token_hash_unique
    ON openfox.runs (execution_token_hash)
    WHERE execution_token_hash IS NOT NULL;

CREATE TABLE openfox.run_action_receipts (
    organization_id uuid NOT NULL,
    run_id uuid NOT NULL,
    seq integer NOT NULL,
    action text NOT NULL,
    resource_type text NOT NULL,
    space_id uuid,
    resource_id uuid NOT NULL,
    identifier text NOT NULL DEFAULT '',
    name text NOT NULL DEFAULT '',
    meta jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (organization_id, run_id, seq),
    FOREIGN KEY (organization_id, run_id) REFERENCES openfox.runs (organization_id, id),
    CONSTRAINT run_action_receipts_seq_positive CHECK (seq > 0),
    CONSTRAINT run_action_receipts_action_valid CHECK (char_length(btrim(action)) BETWEEN 1 AND 64),
    CONSTRAINT run_action_receipts_resource_type_valid CHECK (
        resource_type IN ('agent', 'task', 'iteration', 'automation', 'project', 'crew')
    ),
    CONSTRAINT run_action_receipts_meta_valid CHECK (
        jsonb_typeof(meta) = 'object' AND octet_length(meta::text) <= 4096
    )
);

ALTER TABLE openfox.run_action_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE openfox.run_action_receipts FORCE ROW LEVEL SECURITY;

CREATE POLICY run_action_receipts_tenant_isolation ON openfox.run_action_receipts
    USING (organization_id = openfox_private.current_organization_id())
    WITH CHECK (organization_id = openfox_private.current_organization_id());

CREATE OR REPLACE FUNCTION openfox_private.authenticate_run_execution_token(p_token_hash bytea)
RETURNS TABLE (
    run_id uuid,
    organization_id uuid,
    space_id uuid,
    agent_id uuid,
    actor_user_id uuid
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, openfox
AS $$
    SELECT r.id, r.organization_id, r.space_id, r.agent_id, r.actor_id
      FROM openfox.runs r
      JOIN openfox.password_credentials pc
        ON pc.user_id = r.actor_id
       AND pc.status = 'ACTIVE'
      JOIN openfox.organization_members om
        ON om.organization_id = r.organization_id
       AND om.user_id = r.actor_id
       AND om.status = 'ACTIVE'
     WHERE r.execution_token_hash = p_token_hash
       AND r.state = 'RUNNING'
       AND r.lease_expires_at > clock_timestamp()
     LIMIT 1;
$$;

REVOKE ALL ON FUNCTION openfox_private.authenticate_run_execution_token(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION openfox_private.authenticate_run_execution_token(bytea) TO openfox_app;

RESET ROLE;

GRANT SELECT, INSERT ON openfox.run_action_receipts TO openfox_app;
