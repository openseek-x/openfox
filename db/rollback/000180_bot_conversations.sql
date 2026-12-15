BEGIN;
LOCK TABLE openfox_meta.schema_migrations IN EXCLUSIVE MODE;
DO $$ BEGIN
 IF (SELECT max(migration_number) FROM openfox_meta.schema_migrations) IS DISTINCT FROM 180 THEN RAISE EXCEPTION 'expected migration 180 at schema head'; END IF;
END $$;
CREATE TEMP TABLE rollback_bot_chats ON COMMIT DROP AS SELECT organization_id,id FROM openfox.conversations WHERE bot_id IS NOT NULL;
DELETE FROM openfox.notifications WHERE (organization_id,conversation_id) IN (SELECT * FROM rollback_bot_chats);
DELETE FROM openfox.execution_triggers WHERE (organization_id,conversation_id) IN (SELECT * FROM rollback_bot_chats);
DELETE FROM openfox.conversation_inputs WHERE (organization_id,conversation_id) IN (SELECT * FROM rollback_bot_chats);
DELETE FROM openfox.message_mentions WHERE mentioned_bot_id IS NOT NULL OR (organization_id,message_id) IN (SELECT m.organization_id,m.id FROM openfox.messages m JOIN rollback_bot_chats c ON c.organization_id=m.organization_id AND c.id=m.conversation_id);
DELETE FROM openfox.messages WHERE (organization_id,conversation_id) IN (SELECT * FROM rollback_bot_chats);
UPDATE openfox.messages SET author_kind='SYSTEM',author_bot_id=NULL WHERE author_bot_id IS NOT NULL;
DELETE FROM openfox.conversation_user_state WHERE (organization_id,conversation_id) IN (SELECT * FROM rollback_bot_chats);
DELETE FROM openfox.conversation_members WHERE (organization_id,conversation_id) IN (SELECT * FROM rollback_bot_chats);
DELETE FROM openfox.conversations WHERE bot_id IS NOT NULL;
SET CONSTRAINTS ALL IMMEDIATE;
ALTER TABLE openfox.messages DROP COLUMN author_bot_id,
 ADD CONSTRAINT messages_author_shape_valid CHECK ((author_kind='USER' AND author_user_id IS NOT NULL AND author_agent_id IS NULL) OR (author_kind='AGENT' AND author_user_id IS NULL AND author_agent_id IS NOT NULL) OR (author_kind='SYSTEM' AND author_user_id IS NULL AND author_agent_id IS NULL)),
 ADD CONSTRAINT messages_author_kind_valid CHECK(author_kind IN ('USER','AGENT','SYSTEM'));
ALTER TABLE openfox.message_mentions DROP COLUMN mentioned_bot_id,
 ADD CONSTRAINT message_mentions_target_shape CHECK(num_nonnulls(mentioned_user_id,mentioned_agent_id)=1);
DROP TRIGGER conversations_bot_identity ON openfox.conversations;
DROP FUNCTION openfox_private.guard_bot_conversation_identity();
DROP TRIGGER conversations_scope_valid_trigger ON openfox.conversations;
ALTER TABLE openfox.conversations DROP COLUMN bot_main,DROP COLUMN bot_id,ALTER COLUMN agent_id SET NOT NULL,ALTER COLUMN space_id SET NOT NULL;
CREATE TRIGGER conversations_scope_valid_trigger BEFORE INSERT OR UPDATE ON openfox.conversations FOR EACH ROW EXECUTE FUNCTION openfox_private.validate_conversation_scope();
DELETE FROM openfox_meta.schema_migrations WHERE migration_number=180;
COMMIT;
