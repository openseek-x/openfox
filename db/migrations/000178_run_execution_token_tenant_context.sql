-- OPE-40 返修：修正 Run 执行期令牌认证函数在有效 Run 上返回 0 行（CLI 401）。
-- 根因：authenticate_run_execution_token 以 openfox_migrator（NOBYPASSRLS）身份执行，
--   openfox.runs 已有 migrator 只读策略（000019 runs_dispatch_scan），
--   但 openfox.organization_members 受 FORCE RLS 且只按当前租户上下文放行；
--   认证发生在任何租户上下文建立之前，成员关联被过滤为 0 行。
-- 修正：沿用 preview_invite_link（000037）的模式——先按令牌哈希定位 Run 得到组织，
--   在函数内安装该组织的 organization_worker 租户上下文，校验发起人凭据与成员资格后立即清除上下文；
--   不给 migrator 增加 organization_members 的全局只读策略，避免扩大其他 SECURITY DEFINER 函数的可见范围。
-- 返回列、执行授权与调用方式不变；仅替换函数体（CREATE OR REPLACE 保留属主与 GRANT）。
-- 回滚：重新执行 000177 中的函数定义即可（会恢复 401 缺陷，不建议）。

SET ROLE openfox_migrator;

CREATE OR REPLACE FUNCTION openfox_private.authenticate_run_execution_token(p_token_hash bytea)
RETURNS TABLE (
    run_id uuid,
    organization_id uuid,
    space_id uuid,
    agent_id uuid,
    actor_user_id uuid
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, openfox, openfox_private, pg_temp
AS $$
#variable_conflict use_column
DECLARE
    found_run record;
    allowed boolean;
BEGIN
    IF p_token_hash IS NULL OR octet_length(p_token_hash) <> 32 THEN
        RETURN;
    END IF;
    -- runs 对 migrator 有只读策略，可在无租户上下文时按哈希定位；只接受 RUNNING 且租约未过期的 Run。
    SELECT r.id, r.organization_id, r.space_id, r.agent_id, r.actor_id
      INTO found_run
      FROM openfox.runs r
     WHERE r.execution_token_hash = p_token_hash
       AND r.state = 'RUNNING'
       AND r.lease_expires_at > clock_timestamp()
     LIMIT 1;
    IF NOT FOUND OR found_run.actor_id IS NULL THEN
        RETURN;
    END IF;
    -- 成员表受 FORCE RLS：仅在本组织上下文内校验发起人凭据与成员资格，校验后立即清除上下文。
    PERFORM openfox_private.set_tenant_context(found_run.organization_id,
        '00000000-0000-0000-0000-000000000000', 1, 'organization_worker');
    SELECT EXISTS (
        SELECT 1
          FROM openfox.password_credentials pc
          JOIN openfox.organization_members om
            ON om.user_id = pc.user_id
           AND om.organization_id = found_run.organization_id
           AND om.status = 'ACTIVE'
         WHERE pc.user_id = found_run.actor_id
           AND pc.status = 'ACTIVE'
    ) INTO allowed;
    TRUNCATE TABLE pg_temp.openfox_tenant_context;
    IF NOT allowed THEN
        RETURN;
    END IF;
    run_id := found_run.id;
    organization_id := found_run.organization_id;
    space_id := found_run.space_id;
    agent_id := found_run.agent_id;
    actor_user_id := found_run.actor_id;
    RETURN NEXT;
END
$$;

REVOKE ALL ON FUNCTION openfox_private.authenticate_run_execution_token(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION openfox_private.authenticate_run_execution_token(bytea) TO openfox_app;

RESET ROLE;
