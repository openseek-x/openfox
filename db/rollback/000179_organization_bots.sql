BEGIN;
LOCK TABLE openfox_meta.schema_migrations IN EXCLUSIVE MODE;
DO $$
BEGIN
    IF (SELECT max(migration_number) FROM openfox_meta.schema_migrations) IS DISTINCT FROM 179 THEN
        RAISE EXCEPTION 'expected migration 179 at schema head';
    END IF;
END
$$;
SET LOCAL ROLE openfox_migrator;
DROP TABLE openfox.bot_space_grants, openfox.bot_members;
DROP TABLE openfox.bots;
ALTER TABLE openfox.organizations DROP COLUMN bots_enabled;
RESET ROLE;
DELETE FROM openfox_meta.schema_migrations WHERE migration_number = 179;
COMMIT;
