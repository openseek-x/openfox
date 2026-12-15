SET ROLE openfox_migrator;

ALTER TABLE openfox.runs
    ADD COLUMN bot_id uuid,
    ADD COLUMN bot_entry text,
    ALTER COLUMN agent_id DROP NOT NULL,
    ALTER COLUMN space_id DROP NOT NULL,
    ADD FOREIGN KEY (organization_id,bot_id) REFERENCES openfox.bots(organization_id,id),
    ADD FOREIGN KEY (organization_id,conversation_id) REFERENCES openfox.conversations(organization_id,id),
    ADD CONSTRAINT runs_actor_shape CHECK (
        (bot_id IS NULL AND agent_id IS NOT NULL AND space_id IS NOT NULL AND bot_entry IS NULL)
        OR (bot_id IS NOT NULL AND agent_id IS NULL AND actor_id IS NOT NULL AND bot_entry IS NOT NULL
            AND bot_entry IN ('dm','mention') AND task_id IS NULL AND workspace_selection IS NULL)
    );
CREATE INDEX bot_runs_recent ON openfox.runs(organization_id,bot_id,created_at DESC,id) WHERE bot_id IS NOT NULL;

DROP TRIGGER runs_scope_valid_trigger ON openfox.runs;
CREATE TRIGGER runs_scope_valid_trigger BEFORE INSERT OR UPDATE ON openfox.runs
    FOR EACH ROW WHEN (NEW.bot_id IS NULL) EXECUTE FUNCTION openfox_private.validate_run_scope();

CREATE FUNCTION openfox_private.validate_bot_run_scope() RETURNS trigger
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
          AND (NEW.bot_entry='mention' OR c.bot_id=NEW.bot_id)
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
CREATE TRIGGER runs_bot_scope BEFORE INSERT OR UPDATE ON openfox.runs FOR EACH ROW
    EXECUTE FUNCTION openfox_private.validate_bot_run_scope();

ALTER TABLE openfox.capacity_reservations
    ALTER COLUMN agent_id DROP NOT NULL,
    ADD COLUMN bot_id uuid,
    ADD FOREIGN KEY (organization_id,bot_id) REFERENCES openfox.bots(organization_id,id),
    ADD CONSTRAINT capacity_executor_shape CHECK (num_nonnulls(agent_id,bot_id)=1);
CREATE UNIQUE INDEX bot_single_live_reservation ON openfox.capacity_reservations(organization_id,bot_id)
    WHERE bot_id IS NOT NULL AND status IN ('RESERVED','CLAIMED');

ALTER FUNCTION openfox_private.release_agent_slot(uuid,uuid,text,boolean) RENAME TO decrement_agent_slot;
CREATE FUNCTION openfox_private.release_agent_slot(p_organization_id uuid,p_agent_id uuid,p_pool text,p_strict boolean)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,openfox_private AS $$
    SELECT CASE WHEN p_agent_id IS NULL THEN true
                ELSE openfox_private.decrement_agent_slot(p_organization_id,p_agent_id,p_pool,p_strict) END
$$;
REVOKE ALL ON FUNCTION openfox_private.release_agent_slot(uuid,uuid,text,boolean) FROM PUBLIC;

CREATE FUNCTION openfox_private.reserve_bot_run(p_org uuid,p_run uuid,p_reservation uuid,p_offer uuid,p_ttl integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,openfox,openfox_private AS $$
DECLARE
    item openfox.runs%ROWTYPE;
BEGIN
    IF openfox_private.current_context_source() IS DISTINCT FROM 'organization_worker'
       OR openfox_private.current_organization_id() IS DISTINCT FROM p_org OR p_ttl IS NULL OR p_ttl NOT BETWEEN 1 AND 3600 THEN
        RAISE EXCEPTION 'invalid worker context' USING ERRCODE='42501';
    END IF;
    SELECT * INTO STRICT item FROM openfox.runs WHERE organization_id=p_org AND id=p_run AND bot_id IS NOT NULL
        AND state='QUEUED' AND offer_id IS NULL;
    UPDATE openfox.organization_capacity SET reserved_slots=reserved_slots+1 WHERE organization_id=p_org AND reserved_slots<max_slots;
    IF NOT FOUND THEN RAISE EXCEPTION 'organization capacity exhausted' USING ERRCODE='55000'; END IF;
    UPDATE openfox.physical_devices SET reserved_slots=reserved_slots+1 WHERE id=item.computer_id AND status='ACTIVE' AND reserved_slots<max_slots;
    IF NOT FOUND THEN RAISE EXCEPTION 'physical device capacity exhausted' USING ERRCODE='55000'; END IF;
    IF EXISTS(SELECT FROM openfox.capacity_reservations WHERE organization_id=p_org AND bot_id=item.bot_id AND status IN ('RESERVED','CLAIMED')) THEN
        RAISE EXCEPTION 'agent capacity exhausted' USING ERRCODE='55000';
    END IF;
    INSERT INTO openfox.capacity_reservations(organization_id,id,run_id,generation,device_id,bot_id)
        VALUES(p_org,p_reservation,p_run,item.generation,item.computer_id,item.bot_id);
    INSERT INTO openfox.dispatch_offers(organization_id,id,reservation_id,run_id,generation,target_device_id,expires_at)
        VALUES(p_org,p_offer,p_reservation,p_run,item.generation,item.computer_id,clock_timestamp()+make_interval(secs=>p_ttl));
END
$$;
REVOKE ALL ON FUNCTION openfox_private.reserve_bot_run(uuid,uuid,uuid,uuid,integer) FROM PUBLIC;

CREATE TABLE openfox.bot_access_events (
    organization_id uuid NOT NULL,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    run_id uuid NOT NULL,
    space_id uuid,
    action text NOT NULL CHECK (action IN ('read','write','denied')),
    object_kind text NOT NULL,
    object_id uuid,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (organization_id,id),
    FOREIGN KEY (organization_id,run_id) REFERENCES openfox.runs(organization_id,id),
    FOREIGN KEY (organization_id,space_id) REFERENCES openfox.spaces(organization_id,id)
);
CREATE INDEX bot_access_by_run ON openfox.bot_access_events(organization_id,run_id,created_at);
ALTER TABLE openfox.bot_access_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE openfox.bot_access_events FORCE ROW LEVEL SECURITY;
CREATE POLICY bot_access_tenant ON openfox.bot_access_events USING (organization_id=openfox_private.current_organization_id())
    WITH CHECK (organization_id=openfox_private.current_organization_id());
RESET ROLE;
GRANT EXECUTE ON FUNCTION openfox_private.reserve_bot_run(uuid,uuid,uuid,uuid,integer) TO openfox_app;
GRANT SELECT,INSERT ON openfox.bot_access_events TO openfox_app;
