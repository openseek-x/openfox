BEGIN;
LOCK TABLE openfox_meta.schema_migrations IN EXCLUSIVE MODE;
DO $$ BEGIN
    IF (SELECT max(migration_number) FROM openfox_meta.schema_migrations) IS DISTINCT FROM 185 THEN
        RAISE EXCEPTION 'expected migration 185 at schema head';
    END IF;
END $$;
SET LOCAL ROLE openfox_migrator;
DROP TRIGGER organization_bot_visibility ON openfox.organizations;
DROP FUNCTION openfox_private.sync_bot_directory_visibility();
DROP FUNCTION openfox_private.list_user_organizations(uuid);
CREATE FUNCTION openfox_private.list_user_organizations(p_user_id uuid)
RETURNS TABLE (organization_id uuid, slug text, name text, role text, created_at timestamptz,
               icon_kind text, icon text, icon_upload_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, openfox, openfox_private
AS $$
    SELECT d.organization_id, d.slug, d.name, i.role, d.created_at, d.icon_kind, d.icon, d.icon_upload_id
      FROM openfox.user_organization_index i
      JOIN openfox.organization_directory d ON d.organization_id = i.organization_id
     WHERE i.user_id = p_user_id AND i.membership_status = 'ACTIVE' AND d.deleted_at IS NULL
     ORDER BY d.created_at, d.organization_id
     LIMIT 100
$$;
ALTER FUNCTION openfox_private.list_user_organizations(uuid) OWNER TO openfox_migrator;
REVOKE ALL ON FUNCTION openfox_private.list_user_organizations(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION openfox_private.list_user_organizations(uuid) TO openfox_app;
ALTER TABLE openfox.organization_directory DROP COLUMN bots_enabled;
RESET ROLE;
DELETE FROM openfox_meta.schema_migrations WHERE migration_number = 185;
COMMIT;
