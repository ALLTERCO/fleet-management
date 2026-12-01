--------------UP
-- A late energy write replaces the kept Energy.Query revision of these organizations.
CREATE OR REPLACE FUNCTION device.fn_list_device_organizations(p_ids INT[])
RETURNS TABLE (organization_id VARCHAR)
LANGUAGE sql
STABLE
AS $$
    SELECT DISTINCT l.organization_id
      FROM device.list l
     WHERE l.id = ANY(p_ids)
       AND l.organization_id IS NOT NULL;
$$;
--------------DOWN
DROP FUNCTION IF EXISTS device.fn_list_device_organizations(INT[]);
