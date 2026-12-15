SET ROLE openfox_migrator;

ALTER TABLE openfox.organizations ADD COLUMN bots_enabled boolean NOT NULL DEFAULT true;

CREATE TABLE openfox.bots (
    organization_id uuid NOT NULL REFERENCES openfox.organizations(id),
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    name text NOT NULL CHECK (name = btrim(name) AND char_length(name) BETWEEN 1 AND 40),
    avatar text NOT NULL DEFAULT '' CHECK (octet_length(avatar) <= 2048),
    instructions text NOT NULL DEFAULT '' CHECK (octet_length(instructions) <= 65536),
    description text NOT NULL DEFAULT '' CHECK (octet_length(description) <= 4096),
    model_config jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(model_config) = 'object' AND octet_length(model_config::text) <= 8192),
    device_id uuid,
    runtime text NOT NULL DEFAULT '' CHECK (char_length(runtime) <= 64),
    owner_id uuid NOT NULL,
    created_by uuid NOT NULL,
    ask_policy text NOT NULL DEFAULT 'all' CHECK (ask_policy IN ('all','members')),
    status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    deleted_at timestamptz,
    PRIMARY KEY (organization_id, id),
    FOREIGN KEY (organization_id, owner_id) REFERENCES openfox.organization_members(organization_id, user_id),
    FOREIGN KEY (organization_id, created_by) REFERENCES openfox.organization_members(organization_id, user_id),
    FOREIGN KEY (organization_id, device_id) REFERENCES openfox.device_grants(organization_id, device_id)
);
CREATE UNIQUE INDEX bots_live_name ON openfox.bots (organization_id, lower(name)) WHERE deleted_at IS NULL;

CREATE TABLE openfox.bot_members (
    organization_id uuid NOT NULL,
    bot_id uuid NOT NULL,
    member_id uuid NOT NULL,
    PRIMARY KEY (organization_id, bot_id, member_id),
    FOREIGN KEY (organization_id, bot_id) REFERENCES openfox.bots(organization_id, id),
    FOREIGN KEY (organization_id, member_id) REFERENCES openfox.organization_members(organization_id, user_id)
);

CREATE TABLE openfox.bot_space_grants (
    organization_id uuid NOT NULL,
    bot_id uuid NOT NULL,
    space_id uuid NOT NULL,
    permission text NOT NULL CHECK (permission IN ('read','write')),
    granted_by uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (organization_id, bot_id, space_id),
    FOREIGN KEY (organization_id, bot_id) REFERENCES openfox.bots(organization_id, id),
    FOREIGN KEY (organization_id, space_id) REFERENCES openfox.spaces(organization_id, id),
    FOREIGN KEY (organization_id, granted_by) REFERENCES openfox.organization_members(organization_id, user_id)
);

ALTER TABLE openfox.bots ENABLE ROW LEVEL SECURITY;
ALTER TABLE openfox.bots FORCE ROW LEVEL SECURITY;
CREATE POLICY bots_tenant ON openfox.bots
    USING (organization_id = openfox_private.current_organization_id())
    WITH CHECK (organization_id = openfox_private.current_organization_id());

ALTER TABLE openfox.bot_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE openfox.bot_members FORCE ROW LEVEL SECURITY;
CREATE POLICY bot_members_tenant ON openfox.bot_members
    USING (organization_id = openfox_private.current_organization_id())
    WITH CHECK (organization_id = openfox_private.current_organization_id());

ALTER TABLE openfox.bot_space_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE openfox.bot_space_grants FORCE ROW LEVEL SECURITY;
CREATE POLICY bot_space_grants_tenant ON openfox.bot_space_grants
    USING (organization_id = openfox_private.current_organization_id())
    WITH CHECK (organization_id = openfox_private.current_organization_id());

RESET ROLE;

GRANT UPDATE (bots_enabled) ON openfox.organizations TO openfox_app;
GRANT SELECT, INSERT ON openfox.bots TO openfox_app;
GRANT UPDATE (name, avatar, instructions, description, model_config, device_id, runtime, owner_id, ask_policy, status, updated_at, deleted_at) ON openfox.bots TO openfox_app;
GRANT SELECT, INSERT, DELETE ON openfox.bot_members TO openfox_app;
GRANT SELECT, INSERT, DELETE, UPDATE (permission, granted_by, updated_at) ON openfox.bot_space_grants TO openfox_app;
