SET ROLE openfox_migrator;
ALTER TABLE openfox.organization_directory ADD COLUMN bots_enabled boolean NOT NULL DEFAULT true;

CREATE FUNCTION openfox_private.sync_bot_directory_visibility() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, openfox, openfox_private AS $$
BEGIN
    UPDATE openfox.organization_directory SET bots_enabled = NEW.bots_enabled WHERE organization_id = NEW.id;
    RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION openfox_private.sync_bot_directory_visibility() FROM PUBLIC;
CREATE TRIGGER organization_bot_visibility AFTER UPDATE OF bots_enabled ON openfox.organizations
FOR EACH ROW EXECUTE FUNCTION openfox_private.sync_bot_directory_visibility();

DROP FUNCTION openfox_private.list_user_organizations(uuid);
CREATE FUNCTION openfox_private.list_user_organizations(p_user_id uuid)
RETURNS TABLE (organization_id uuid, slug text, name text, role text, created_at timestamptz,
               icon_kind text, icon text, icon_upload_id uuid, bots_enabled boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, openfox, openfox_private
AS $$
    SELECT d.organization_id, d.slug, d.name, i.role, d.created_at, d.icon_kind, d.icon, d.icon_upload_id, d.bots_enabled
      FROM openfox.user_organization_index i
      JOIN openfox.organization_directory d ON d.organization_id = i.organization_id
     WHERE i.user_id = p_user_id AND i.membership_status = 'ACTIVE' AND d.deleted_at IS NULL
     ORDER BY d.created_at, d.organization_id
     LIMIT 100
$$;
ALTER FUNCTION openfox_private.list_user_organizations(uuid) OWNER TO openfox_migrator;
REVOKE ALL ON FUNCTION openfox_private.list_user_organizations(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION openfox_private.list_user_organizations(uuid) TO openfox_app;
RESET ROLE;
