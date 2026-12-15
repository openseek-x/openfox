BEGIN;
LOCK TABLE openfox_meta.schema_migrations IN EXCLUSIVE MODE;
DO $$ BEGIN
    IF (SELECT max(migration_number) FROM openfox_meta.schema_migrations) IS DISTINCT FROM 189 THEN
        RAISE EXCEPTION 'expected migration 189 at schema head';
    END IF;
END $$;
SET LOCAL ROLE openfox_migrator;
ALTER TABLE openfox.bots DROP COLUMN memory;
RESET ROLE;
DELETE FROM openfox_meta.schema_migrations WHERE migration_number=189;
COMMIT;
