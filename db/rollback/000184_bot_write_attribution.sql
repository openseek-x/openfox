BEGIN;
LOCK TABLE openfox_meta.schema_migrations IN EXCLUSIVE MODE;
DO $$ BEGIN IF (SELECT max(migration_number) FROM openfox_meta.schema_migrations) IS DISTINCT FROM 184 THEN RAISE EXCEPTION 'expected migration 184 at schema head'; END IF; END $$;
ALTER TABLE openfox.task_comments DROP COLUMN author_bot_id;
DELETE FROM openfox_meta.schema_migrations WHERE migration_number=184;
COMMIT;
