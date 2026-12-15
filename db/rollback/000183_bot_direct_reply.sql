BEGIN;
LOCK TABLE openfox_meta.schema_migrations IN EXCLUSIVE MODE;
DO $$ BEGIN
 IF (SELECT max(migration_number) FROM openfox_meta.schema_migrations) IS DISTINCT FROM 183 THEN RAISE EXCEPTION 'expected migration 183 at schema head'; END IF;
END $$;
DO $$ BEGIN
 IF EXISTS(SELECT FROM openfox.runs WHERE bot_id IS NOT NULL AND state IN ('QUEUED','PREPARING','RUNNING','CANCEL_REQUESTED')) THEN RAISE EXCEPTION 'finish or cancel active Bot runs before rollback'; END IF;
END $$;
DROP FUNCTION openfox_private.deliver_bot_direct_reply(uuid,uuid);
DROP POLICY bot_reply_message_insert ON openfox.direct_messages;
DROP POLICY bot_reply_chat_update ON openfox.direct_chats;
DROP POLICY bot_reply_chat_select ON openfox.direct_chats;
DELETE FROM openfox_meta.schema_migrations WHERE migration_number=183;
COMMIT;
