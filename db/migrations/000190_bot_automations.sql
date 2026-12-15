SET ROLE openfox_migrator;
ALTER TABLE openfox.automations ALTER COLUMN space_id DROP NOT NULL,
    DROP CONSTRAINT automations_assignee_kind_valid,
    ADD CONSTRAINT automations_assignee_kind_valid CHECK ((assignee_kind IN ('AGENT','CREW') AND space_id IS NOT NULL) OR (assignee_kind='BOT' AND space_id IS NULL)),
    ADD COLUMN bot_space_id uuid,
    ADD FOREIGN KEY (organization_id,bot_space_id) REFERENCES openfox.spaces(organization_id,id),
    ADD COLUMN result_target text CHECK(result_target IN ('main','new','conversation')),
    ADD COLUMN result_chat_id uuid,
    ADD FOREIGN KEY (organization_id,result_chat_id) REFERENCES openfox.conversations(organization_id,id);
ALTER TABLE openfox.automation_triggers ALTER COLUMN space_id DROP NOT NULL,
    DROP CONSTRAINT automation_triggers_kind_valid, DROP CONSTRAINT automation_triggers_schedule_valid,
    ADD CONSTRAINT automation_triggers_kind_valid CHECK(kind IN ('once','schedule','task_status','comment','webhook')),
    ADD CONSTRAINT automation_triggers_schedule_valid CHECK(kind IN ('once','schedule') OR next_run_at IS NULL);
ALTER TABLE openfox.automation_runs DROP CONSTRAINT automation_runs_trigger_kind_valid,
    ADD CONSTRAINT automation_runs_trigger_kind_valid CHECK(trigger_kind IN ('manual','once','schedule','task_status','comment','webhook'));
CREATE OR REPLACE FUNCTION openfox_private.enqueue_automation_task_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, openfox, openfox_private
AS $$
BEGIN
    IF coalesce(current_setting('openfox.import_job', true), '') <> '' THEN
        RETURN NULL;
    END IF;
    INSERT INTO openfox.automation_events (organization_id, kind, space_id, task_id, status_id, actor_user_id)
    SELECT n.organization_id, 'task_status', n.space_id, n.id, n.status_id,
           NULLIF(openfox_private.current_actor_id(), '00000000-0000-0000-0000-000000000000'::uuid)
      FROM changed_new n
      JOIN changed_old o ON o.organization_id = n.organization_id AND o.id = n.id
     WHERE n.status_id IS DISTINCT FROM o.status_id
       AND n.deleted_at IS NULL
       AND EXISTS (SELECT 1 FROM openfox.automation_triggers t
                    WHERE t.organization_id = n.organization_id AND (t.space_id = n.space_id OR t.space_id IS NULL)
                      AND t.kind = 'task_status' AND t.enabled);
    RETURN NULL;
END
$$;
CREATE OR REPLACE FUNCTION openfox_private.enqueue_automation_comment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, openfox, openfox_private
AS $$
BEGIN
    IF coalesce(current_setting('openfox.import_job', true), '') <> '' THEN
        RETURN NULL;
    END IF;
    INSERT INTO openfox.automation_events (organization_id, kind, space_id, task_id, comment_id, actor_user_id)
    SELECT n.organization_id, 'comment', n.space_id, n.task_id, n.id, n.author_user_id
      FROM changed_new n
     WHERE n.author_bot_id IS NULL AND n.author_agent_id IS NULL
       AND EXISTS (SELECT 1 FROM openfox.automation_triggers t
                    WHERE t.organization_id = n.organization_id AND (t.space_id = n.space_id OR t.space_id IS NULL)
                      AND t.kind = 'comment' AND t.enabled);
    RETURN NULL;
END
$$;
CREATE OR REPLACE FUNCTION openfox_private.list_automation_due_organizations(p_after uuid, p_limit integer)
RETURNS TABLE (organization_id uuid)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, openfox, openfox_private
AS $$
BEGIN
    IF p_limit IS NULL OR p_limit < 1 OR p_limit > 500 THEN
        RAISE EXCEPTION 'invalid automation scan limit' USING ERRCODE = '22023';
    END IF;
    RETURN QUERY
    SELECT o.organization_id FROM (
        SELECT t.organization_id FROM openfox.automation_triggers t
         JOIN openfox.automations a ON a.organization_id=t.organization_id AND a.id=t.automation_id
         WHERE a.enabled AND t.enabled AND t.kind IN ('schedule','once') AND t.next_run_at <= clock_timestamp()
        UNION
        SELECT e.organization_id FROM openfox.automation_events e WHERE e.processed_at IS NULL
    ) o
    JOIN openfox.organization_directory d ON d.organization_id = o.organization_id AND d.deleted_at IS NULL
     WHERE p_after IS NULL OR o.organization_id > p_after
     ORDER BY o.organization_id
     LIMIT p_limit;
END
$$;
CREATE OR REPLACE FUNCTION openfox_private.validate_bot_run_scope() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,openfox AS $$
BEGIN
    IF TG_OP='UPDATE' THEN
        IF (OLD.bot_id IS NOT NULL OR NEW.bot_id IS NOT NULL) AND
            (NEW.organization_id,NEW.bot_id,NEW.actor_id,NEW.conversation_id,NEW.space_id,NEW.computer_id,NEW.grant_id,NEW.bot_entry)
            IS DISTINCT FROM (OLD.organization_id,OLD.bot_id,OLD.actor_id,OLD.conversation_id,OLD.space_id,OLD.computer_id,OLD.grant_id,OLD.bot_entry) THEN
            RAISE EXCEPTION 'bot run identity is immutable' USING ERRCODE='23514';
        END IF;
        RETURN NEW;
    END IF;
    IF NEW.bot_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM openfox.conversations c
        JOIN openfox.bots b ON b.organization_id=c.organization_id AND b.id=NEW.bot_id
        JOIN openfox.organizations o ON o.id=b.organization_id AND o.bots_enabled
        JOIN openfox.organization_members m ON m.organization_id=b.organization_id AND m.user_id=NEW.actor_id AND m.status='ACTIVE'
        JOIN openfox.device_grants g ON g.organization_id=b.organization_id AND g.id=NEW.grant_id AND g.device_id=NEW.computer_id
        WHERE b.organization_id=NEW.organization_id AND c.id=NEW.conversation_id
          AND c.space_id IS NOT DISTINCT FROM NEW.space_id AND b.status='active' AND b.deleted_at IS NULL
          AND (c.bot_id IS NULL OR c.owner_user_id=NEW.actor_id)
          AND (NEW.bot_entry IN ('mention','automation') OR c.bot_id=NEW.bot_id)
          AND (b.ask_policy='all' OR EXISTS (SELECT 1 FROM openfox.bot_members bm WHERE bm.organization_id=b.organization_id AND bm.bot_id=b.id AND bm.member_id=NEW.actor_id))
          AND g.status='ACTIVE' AND g.permission_version=NEW.grant_version
          AND (g.scope='ORGANIZATION' OR (g.scope='PERSONAL' AND g.scope_user_id=NEW.actor_id))
          AND (b.device_id IS NULL OR b.device_id=g.device_id)
    ) THEN
        RAISE EXCEPTION 'bot run scope invalid' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END
$$;
RESET ROLE;
