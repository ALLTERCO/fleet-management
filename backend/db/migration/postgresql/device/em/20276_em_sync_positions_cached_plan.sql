--------------UP
-- Sync positions keep their plan per connection: inlined, the caller planned the stats chunks on every call.
SET search_path TO device_em, public;

-- A pull asks only for the time between the bookmark and the next stored record.
CREATE OR REPLACE FUNCTION device_em.fn_em_sync_positions(p_devices INT[])
RETURNS TABLE (
    device      INT,
    channel     INT,
    created     BIGINT,
    next_stored BIGINT
)
LANGUAGE plpgsql
STABLE
AS $$
BEGIN
    RETURN QUERY
    SELECT s.device, s.channel, s.created,
           CASE WHEN s.recorded IS NOT NULL THEN (
               SELECT EXTRACT(EPOCH FROM min(lower(p)))::BIGINT
                 FROM unnest(s.recorded) AS p
                WHERE lower(p) > to_timestamp(s.created)
                  AND lower(p) < to_timestamp(s.created) + INTERVAL '1 day'
           ) ELSE (
               SELECT EXTRACT(EPOCH FROM min(st.ts))::BIGINT
                 FROM device_em.stats st
                WHERE st.device = s.device
                  AND st.channel = s.channel
                  AND st.tag = 'total_act_energy'
                  AND st.source = 'em_sync'
                  AND st.ts > to_timestamp(s.created)
                  AND st.ts < to_timestamp(s.created) + INTERVAL '1 day'
           ) END
      FROM device_em.sync s
     WHERE s.device = ANY(p_devices)
       AND s.channel IS NOT NULL
       AND s.created IS NOT NULL
     ORDER BY s.device, s.channel;
END;
$$;

--------------DOWN
SET search_path TO device_em, public;

-- A pull asks only for the time between the bookmark and the next stored record.
CREATE OR REPLACE FUNCTION device_em.fn_em_sync_positions(p_devices INT[])
RETURNS TABLE (
    device      INT,
    channel     INT,
    created     BIGINT,
    next_stored BIGINT
)
LANGUAGE sql
STABLE
AS $$
    SELECT s.device, s.channel, s.created,
           CASE WHEN s.recorded IS NOT NULL THEN (
               SELECT EXTRACT(EPOCH FROM min(lower(p)))::BIGINT
                 FROM unnest(s.recorded) AS p
                WHERE lower(p) > to_timestamp(s.created)
                  AND lower(p) < to_timestamp(s.created) + INTERVAL '1 day'
           ) ELSE (
               SELECT EXTRACT(EPOCH FROM min(st.ts))::BIGINT
                 FROM device_em.stats st
                WHERE st.device = s.device
                  AND st.channel = s.channel
                  AND st.tag = 'total_act_energy'
                  AND st.source = 'em_sync'
                  AND st.ts > to_timestamp(s.created)
                  AND st.ts < to_timestamp(s.created) + INTERVAL '1 day'
           ) END
      FROM device_em.sync s
     WHERE s.device = ANY(p_devices)
       AND s.channel IS NOT NULL
       AND s.created IS NOT NULL
     ORDER BY s.device, s.channel;
$$;
