SET ROLE openfox_migrator;

CREATE OR REPLACE FUNCTION openfox_private.list_dispatch_organizations(p_after uuid, p_limit integer)
RETURNS TABLE (organization_id uuid)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, openfox, openfox_private
AS $$
BEGIN
    IF p_limit IS NULL OR p_limit < 1 OR p_limit > 500 THEN
        RAISE EXCEPTION 'invalid dispatch organization limit' USING ERRCODE = '22023';
    END IF;
    RETURN QUERY
    WITH work AS (
        SELECT i.organization_id FROM openfox.conversation_inputs i WHERE i.status = 'PENDING'
 AND NOT EXISTS (SELECT 1 FROM openfox.runs r WHERE r.organization_id=i.organization_id AND r.conversation_id=i.conversation_id AND r.state IN ('QUEUED','PREPARING','RUNNING','CANCEL_REQUESTED'))
        UNION
        SELECT r.organization_id FROM openfox.runs r
 LEFT JOIN openfox.agents a ON a.organization_id=r.organization_id AND a.id=r.agent_id
 WHERE r.state = 'QUEUED' AND (NOT r.schedule_pending OR r.not_before <= clock_timestamp() OR r.schedule_config_version IS DISTINCT FROM a.current_config_version)
        UNION
        SELECT o.organization_id FROM openfox.dispatch_offers o
         WHERE o.status = 'LIVE' AND o.expires_at <= clock_timestamp()
        UNION
        SELECT r.organization_id FROM openfox.runs r
         WHERE r.lease_expires_at IS NOT NULL
           AND r.lease_expires_at <= clock_timestamp()
           AND r.reconciliation_required = false
           AND r.state IN ('PREPARING', 'RUNNING', 'CANCEL_REQUESTED')
        UNION
        SELECT c.organization_id FROM openfox.capacity_reservations c
          LEFT JOIN openfox.runs r ON r.organization_id = c.organization_id AND r.id = c.run_id
         WHERE c.status IN ('RESERVED', 'CLAIMED')
           AND c.created_at <= clock_timestamp() - interval '1 minute'
           AND (r.id IS NULL
                OR r.state IN ('SUCCEEDED', 'FAILED', 'CANCELED')
                OR r.reservation_id IS DISTINCT FROM c.id)
        UNION
        SELECT e.organization_id FROM openfox.task_agent_events e WHERE e.processed_at IS NULL
        UNION
        SELECT d.organization_id FROM openfox.task_drafts d WHERE d.finished_at IS NULL
    )
    SELECT w.organization_id
      FROM work w
     ORDER BY (p_after IS NOT NULL AND w.organization_id <= p_after), w.organization_id
     LIMIT p_limit;
END
$$;

CREATE FUNCTION openfox_private.bot_direct_peer(p_run uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,openfox,openfox_private AS $$
    SELECT CASE WHEN d.user_low=r.actor_id THEN d.user_high ELSE d.user_low END
      FROM openfox.runs r
      JOIN openfox.conversations c ON c.organization_id=r.organization_id AND c.id=r.conversation_id
      JOIN openfox.direct_chats d ON d.organization_id=c.organization_id AND d.id=c.bot_direct_chat_id
     WHERE r.organization_id=openfox_private.current_organization_id() AND r.id=p_run
       AND r.bot_id IS NOT NULL AND r.actor_id IN (d.user_low,d.user_high)
       AND ((openfox_private.current_context_source()='device_request' AND r.computer_id=openfox_private.current_actor_id())
         OR (openfox_private.current_context_source()='user_request' AND r.actor_id=openfox_private.current_actor_id())
         OR openfox_private.current_context_source()='organization_worker')
$$;
REVOKE ALL ON FUNCTION openfox_private.bot_direct_peer(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION openfox_private.bot_direct_peer(uuid) TO openfox_app;
RESET ROLE;
