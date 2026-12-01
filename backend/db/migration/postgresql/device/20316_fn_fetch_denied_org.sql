--------------UP
-- Denied devices are listed per organization; device.fn_fetch has no tenant filter.
CREATE OR REPLACE FUNCTION device.fn_fetch_denied(
    p_organization_id VARCHAR
) RETURNS TABLE (
        external_id VARCHAR(50),
        id INT,
        control_access SMALLINT,
        created TIMESTAMPTZ,
        updated TIMESTAMPTZ,
        jdoc JSONB
    )
LANGUAGE sql
STABLE
AS $$
    SELECT d.external_id, d.id, d.control_access, d.created, d.updated, d.jdoc
      FROM device.list d
     WHERE d.kind = 'physical'
       AND d.control_access = 2
       AND d.organization_id = p_organization_id;
$$;
--------------DOWN
DROP FUNCTION IF EXISTS device.fn_fetch_denied(VARCHAR);
