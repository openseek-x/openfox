BEGIN;
LOCK TABLE openfox_meta.schema_migrations IN EXCLUSIVE MODE;
DO $$ BEGIN
 IF (SELECT max(migration_number) FROM openfox_meta.schema_migrations) IS DISTINCT FROM 181 THEN RAISE EXCEPTION 'expected migration 181 at schema head'; END IF;
END $$;
CREATE TEMP TABLE rollback_bot_runs ON COMMIT DROP AS SELECT organization_id,id FROM openfox.runs WHERE bot_id IS NOT NULL;
DO $$ BEGIN
 IF EXISTS(SELECT FROM openfox.runs WHERE bot_id IS NOT NULL AND state IN ('QUEUED','PREPARING','RUNNING','CANCEL_REQUESTED')) THEN
 RAISE EXCEPTION 'finish or cancel active Bot runs before rollback'; END IF;
END $$;
DROP TABLE openfox.bot_access_events;
DELETE FROM openfox.run_reconciliation_evidence WHERE (organization_id,run_id) IN (SELECT * FROM rollback_bot_runs);
DELETE FROM openfox.run_reconciliation_cases WHERE (organization_id,run_id) IN (SELECT * FROM rollback_bot_runs);
DELETE FROM openfox.conversation_inputs WHERE (organization_id,run_id) IN (SELECT * FROM rollback_bot_runs);
DELETE FROM openfox.execution_triggers WHERE (organization_id,run_id) IN (SELECT * FROM rollback_bot_runs);
DELETE FROM openfox.run_action_receipts WHERE (organization_id,run_id) IN (SELECT * FROM rollback_bot_runs);
DELETE FROM openfox.run_events WHERE (organization_id,run_id) IN (SELECT * FROM rollback_bot_runs);
DELETE FROM openfox.run_results WHERE (organization_id,run_id) IN (SELECT * FROM rollback_bot_runs);
DELETE FROM openfox.run_resource_snapshots WHERE (organization_id,run_id) IN (SELECT * FROM rollback_bot_runs);
DELETE FROM openfox.run_idempotency WHERE (organization_id,run_id) IN (SELECT * FROM rollback_bot_runs);
DELETE FROM openfox.run_supervisor_facts WHERE (organization_id,run_id) IN (SELECT * FROM rollback_bot_runs);
DELETE FROM openfox.dispatch_offers WHERE (organization_id,run_id) IN (SELECT * FROM rollback_bot_runs);
DELETE FROM openfox.capacity_reservations WHERE bot_id IS NOT NULL;
DELETE FROM openfox.runs WHERE bot_id IS NOT NULL;
DROP FUNCTION openfox_private.reserve_bot_run(uuid,uuid,uuid,uuid,integer);
DROP FUNCTION openfox_private.release_agent_slot(uuid,uuid,text,boolean);
ALTER FUNCTION openfox_private.decrement_agent_slot(uuid,uuid,text,boolean) RENAME TO release_agent_slot;
ALTER TABLE openfox.capacity_reservations DROP COLUMN bot_id, ALTER COLUMN agent_id SET NOT NULL;
DROP TRIGGER runs_bot_scope ON openfox.runs;
DROP FUNCTION openfox_private.validate_bot_run_scope();
DROP TRIGGER runs_scope_valid_trigger ON openfox.runs;
ALTER TABLE openfox.runs DROP COLUMN bot_id, DROP COLUMN bot_entry, ALTER COLUMN agent_id SET NOT NULL, ALTER COLUMN space_id SET NOT NULL;
CREATE TRIGGER runs_scope_valid_trigger BEFORE INSERT OR UPDATE ON openfox.runs FOR EACH ROW EXECUTE FUNCTION openfox_private.validate_run_scope();
DELETE FROM openfox_meta.schema_migrations WHERE migration_number=181;
COMMIT;
