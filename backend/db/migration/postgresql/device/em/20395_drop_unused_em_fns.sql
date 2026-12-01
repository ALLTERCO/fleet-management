--------------UP
-- LINT-IGNORE: additive-only (deliberate removal approved by the owner)
-- No caller: sync status is read by fn_sync_status_v2; pull pause stats are unused.
DROP FUNCTION IF EXISTS device_em.fn_sync_status(INT[], INT[]);
DROP FUNCTION IF EXISTS device_em.fn_rollup_pull_pause_stats(BIGINT);
--------------DOWN
SET search_path TO device_em, public;
-- from 20181_em_rollup_close_once.sql
CREATE OR REPLACE FUNCTION device_em.fn_sync_status(
    p_devices INT[],
    p_channels INT[]
)
RETURNS TABLE (
    device INT,
    channel INT,
    sync_created BIGINT,
    rollup_pending BIGINT,
    oldest_rollup_dirty TIMESTAMPTZ
)
LANGUAGE sql
STABLE
AS $$
    SELECT s.device, s.channel, s.sync_created, s.rollup_pending, s.oldest_rollup_dirty
      FROM device_em.fn_sync_status_v2(p_devices, p_channels) s;
$$;

-- from 20231_em_meter_records.sql
CREATE OR REPLACE FUNCTION device_em.fn_rollup_pull_pause_stats(p_limit BIGINT DEFAULT NULL)
RETURNS TABLE (dirty_count BIGINT, oldest_age_seconds DOUBLE PRECISION)
LANGUAGE sql
STABLE
AS $$
    SELECT (SELECT count(*)
              FROM (SELECT 1
                      FROM device_em.rollup_dirty d
                     WHERE d.blocked_at IS NULL
                       AND d.ready_at <= now()
                     LIMIT p_limit) due)::BIGINT,
           COALESCE(EXTRACT(EPOCH FROM now() - (
               SELECT min(d.ready_at)
                 FROM device_em.rollup_dirty d
                WHERE d.blocked_at IS NULL
                  AND d.ready_at <= now()
           )), 0)::DOUBLE PRECISION;
$$;
