BEGIN;
LOCK TABLE openfox_meta.schema_migrations IN EXCLUSIVE MODE;
DO $$ BEGIN
    IF (SELECT max(migration_number) FROM openfox_meta.schema_migrations) IS DISTINCT FROM 187 THEN
        RAISE EXCEPTION 'expected migration 187 at schema head';
    END IF;
END $$;
SET LOCAL ROLE openfox_migrator;
ALTER TABLE openfox.runs DISABLE TRIGGER runs_bot_scope;
RESET ROLE;
UPDATE openfox.runs SET bot_entry=CASE WHEN space_id IS NULL THEN 'dm' ELSE 'mention' END WHERE bot_entry IN ('summon','automation');
SET LOCAL ROLE openfox_migrator;
ALTER TABLE openfox.runs ENABLE TRIGGER runs_bot_scope;
ALTER TABLE openfox.runs DROP CONSTRAINT runs_actor_shape, ADD CONSTRAINT runs_actor_shape CHECK (
        (bot_id IS NULL AND agent_id IS NOT NULL AND space_id IS NOT NULL AND bot_entry IS NULL)
        OR (bot_id IS NOT NULL AND agent_id IS NULL AND actor_id IS NOT NULL AND bot_entry IS NOT NULL
            AND bot_entry IN ('dm','mention') AND task_id IS NULL AND workspace_selection IS NULL)
    );
ALTER TABLE openfox.conversations DROP COLUMN bot_task_id;

RESET ROLE;
DELETE FROM openfox_meta.schema_migrations WHERE migration_number=187;
COMMIT;
