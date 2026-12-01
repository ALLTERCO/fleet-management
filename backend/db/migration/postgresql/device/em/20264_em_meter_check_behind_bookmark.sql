--------------UP
-- A fresh gap only makes the meter check due when it lies behind the bookmark; an import's block tails are filled by the next page.
SET search_path TO device_em, public;

-- Channels whose missing time the meter was not asked about for a day, or that gained a gap behind the bookmark.
CREATE OR REPLACE FUNCTION device_em.fn_em_meter_check_due(p_devices INT[])
RETURNS TABLE (device INT, channel INT)
LANGUAGE sql
STABLE
AS $$
    SELECT DISTINCT r.device, r.channel
      FROM device_em.em_incomplete_range r
      LEFT JOIN device_em.em_completeness_state s
        ON s.device = r.device AND s.channel = r.channel
      LEFT JOIN device_em.sync sy
        ON sy.device = r.device AND sy.channel = r.channel
     WHERE r.device = ANY(p_devices)
       AND r.kind = 'missing_records'
       AND r.resolved_at IS NULL
       AND r.reason IS DISTINCT FROM 'not_on_meter'
       AND r.range_to < now() - INTERVAL '1 hour'
       AND (s.meter_checked_at IS NULL
            OR s.meter_checked_at < now() - INTERVAL '1 day'
            OR (r.detected_at > s.meter_checked_at
                AND r.range_from < COALESCE(to_timestamp(sy.created), 'infinity')))
     ORDER BY 1, 2;
$$;

--------------DOWN
SET search_path TO device_em, public;

CREATE OR REPLACE FUNCTION device_em.fn_em_meter_check_due(p_devices INT[])
RETURNS TABLE (device INT, channel INT)
LANGUAGE sql
STABLE
AS $$
    SELECT DISTINCT r.device, r.channel
      FROM device_em.em_incomplete_range r
      LEFT JOIN device_em.em_completeness_state s
        ON s.device = r.device AND s.channel = r.channel
     WHERE r.device = ANY(p_devices)
       AND r.kind = 'missing_records'
       AND r.resolved_at IS NULL
       AND r.reason IS DISTINCT FROM 'not_on_meter'
       AND r.range_to < now() - INTERVAL '1 hour'
       AND (s.meter_checked_at IS NULL
            OR s.meter_checked_at < now() - INTERVAL '1 day'
            OR r.detected_at > s.meter_checked_at)
     ORDER BY 1, 2;
$$;
