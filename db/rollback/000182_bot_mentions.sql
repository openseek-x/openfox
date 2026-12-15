BEGIN;
LOCK TABLE openfox_meta.schema_migrations IN EXCLUSIVE MODE;
DO $$ BEGIN
 IF (SELECT max(migration_number) FROM openfox_meta.schema_migrations) IS DISTINCT FROM 182 THEN RAISE EXCEPTION 'expected migration 182 at schema head'; END IF;
END $$;
DELETE FROM openfox.direct_messages WHERE author_bot_id IS NOT NULL;
ALTER TABLE openfox.direct_messages DROP COLUMN author_bot_id, ALTER COLUMN author_id SET NOT NULL;
ALTER TABLE openfox.conversations DROP COLUMN bot_direct_chat_id;
ALTER TABLE openfox.conversation_inputs DROP COLUMN target_bot_id;
DELETE FROM openfox_meta.schema_migrations WHERE migration_number=182;
COMMIT;
