-- Open rejected meter blocks per organization, for the system health check.
--------------UP
SET search_path TO public;

CREATE OR REPLACE FUNCTION device_em.fn_sync_rejected_open_count_by_org()
RETURNS TABLE (
    organization_id VARCHAR,
    open_count      BIGINT
)
LANGUAGE sql
STABLE
AS
$$
    SELECT d.organization_id, count(*)
    FROM device_em.sync_rejected r
    JOIN device.list d ON d.id = r.device
    WHERE r.requeued_at IS NULL
      AND d.organization_id IS NOT NULL
    GROUP BY d.organization_id;
$$;

--------------DOWN

DROP FUNCTION IF EXISTS device_em.fn_sync_rejected_open_count_by_org();
