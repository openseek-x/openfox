SET ROLE openfox_migrator;

ALTER TABLE openfox.conversations
    ADD COLUMN bot_id uuid,
    ADD COLUMN bot_main boolean NOT NULL DEFAULT false,
    ALTER COLUMN space_id DROP NOT NULL,
    ALTER COLUMN agent_id DROP NOT NULL,
    ADD FOREIGN KEY (organization_id,bot_id) REFERENCES openfox.bots(organization_id,id),
    ADD CONSTRAINT conversations_executor_shape CHECK (
        (bot_id IS NULL AND agent_id IS NOT NULL AND space_id IS NOT NULL AND NOT bot_main)
        OR (bot_id IS NOT NULL AND agent_id IS NULL AND space_id IS NULL AND task_id IS NULL AND crew_id IS NULL
            AND visibility='PRIVATE' AND origin='USER' AND workspace_selection IS NULL)
    );
CREATE UNIQUE INDEX bot_main_conversation ON openfox.conversations(organization_id,bot_id,owner_user_id) WHERE bot_main;
CREATE INDEX bot_recent_conversations ON openfox.conversations(organization_id,bot_id,owner_user_id,updated_at DESC,id) WHERE bot_id IS NOT NULL;

DROP TRIGGER conversations_scope_valid_trigger ON openfox.conversations;
CREATE TRIGGER conversations_scope_valid_trigger BEFORE INSERT OR UPDATE ON openfox.conversations
    FOR EACH ROW WHEN (NEW.bot_id IS NULL) EXECUTE FUNCTION openfox_private.validate_conversation_scope();

CREATE FUNCTION openfox_private.guard_bot_conversation_identity() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
    IF OLD.bot_id IS DISTINCT FROM NEW.bot_id OR (OLD.bot_id IS NOT NULL AND
        (NEW.organization_id,NEW.owner_user_id,NEW.bot_main) IS DISTINCT FROM
        (OLD.organization_id,OLD.owner_user_id,OLD.bot_main)) THEN
        RAISE EXCEPTION 'conversation identity is immutable' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END
$$;
CREATE TRIGGER conversations_bot_identity BEFORE UPDATE ON openfox.conversations FOR EACH ROW
    EXECUTE FUNCTION openfox_private.guard_bot_conversation_identity();

ALTER TABLE openfox.message_mentions
    ADD COLUMN mentioned_bot_id uuid,
    ADD FOREIGN KEY (organization_id,mentioned_bot_id) REFERENCES openfox.bots(organization_id,id),
    DROP CONSTRAINT message_mentions_target_shape,
    ADD CONSTRAINT message_mentions_target_shape CHECK (num_nonnulls(mentioned_user_id,mentioned_agent_id,mentioned_bot_id)=1);
CREATE UNIQUE INDEX message_mentions_bot_unique ON openfox.message_mentions(organization_id,message_id,mentioned_bot_id) WHERE mentioned_bot_id IS NOT NULL;

ALTER TABLE openfox.messages
    ADD COLUMN author_bot_id uuid,
    ADD FOREIGN KEY (organization_id,author_bot_id) REFERENCES openfox.bots(organization_id,id),
    DROP CONSTRAINT messages_author_shape_valid, DROP CONSTRAINT messages_author_kind_valid,
    ADD CONSTRAINT messages_author_shape_valid CHECK (
        (author_kind='SYSTEM' AND num_nonnulls(author_user_id,author_agent_id,author_bot_id)=0)
        OR (num_nonnulls(author_user_id,author_agent_id,author_bot_id)=1 AND
            ((author_kind='USER' AND author_user_id IS NOT NULL)
            OR (author_kind='AGENT' AND author_agent_id IS NOT NULL)
            OR (author_kind='BOT' AND author_bot_id IS NOT NULL)))
    );

RESET ROLE;
