SET ROLE openfox_migrator;
ALTER TABLE openfox.bots ADD COLUMN write_confirm boolean NOT NULL DEFAULT true;
CREATE TABLE openfox.bot_write_requests (
    organization_id uuid NOT NULL,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    run_id uuid NOT NULL, bot_id uuid NOT NULL, actor_id uuid NOT NULL, space_id uuid NOT NULL, task_id uuid,
    kind text NOT NULL CHECK (kind IN ('task.create','task.comment','task.update')),
    payload jsonb NOT NULL, request_key text NOT NULL,
    state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','confirmed','rejected','denied')),
    result_id uuid, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (organization_id,id), UNIQUE (organization_id,run_id,request_key,kind),
    FOREIGN KEY (organization_id,run_id) REFERENCES openfox.runs(organization_id,id),
    FOREIGN KEY (organization_id,bot_id) REFERENCES openfox.bots(organization_id,id)
);
CREATE INDEX bot_pending_by_actor ON openfox.bot_write_requests (organization_id,bot_id,actor_id,created_at) WHERE state='pending';
ALTER TABLE openfox.bot_write_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE openfox.bot_write_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY bot_write_tenant ON openfox.bot_write_requests USING (organization_id=openfox_private.current_organization_id());
RESET ROLE;
GRANT UPDATE(write_confirm) ON openfox.bots TO openfox_app;
GRANT SELECT,INSERT,UPDATE(state,result_id) ON openfox.bot_write_requests TO openfox_app;
