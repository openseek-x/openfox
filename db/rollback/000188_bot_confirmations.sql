BEGIN;
LOCK TABLE openfox_meta.schema_migrations IN EXCLUSIVE MODE;
DO $$ BEGIN
    IF (SELECT max(migration_number) FROM openfox_meta.schema_migrations) IS DISTINCT FROM 188 THEN
        RAISE EXCEPTION 'expected migration 188 at schema head';
    END IF;
END $$;
SET LOCAL ROLE openfox_migrator;
DROP TABLE openfox.bot_write_requests; ALTER TABLE openfox.bots DROP COLUMN write_confirm;
RESET ROLE;
DELETE FROM openfox_meta.schema_migrations WHERE migration_number=188;
COMMIT;
