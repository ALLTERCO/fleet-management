--------------UP
-- A device-day was released for the totals rebuild when the meter's bookmark passed the day end, while the day's
-- last staged readings were built about 10 minutes later and logged the day again: about two rebuilds per
-- device-day. A day now also waits while the history stage holds readings of it, so it is rebuilt once, after
-- its history is built. Days with nothing staged (live days) do not wait; the 1-day cap stays.
-- Research: report/local-ci/scale-tests/totals/why-rebuilt.md.
SET search_path TO device_em, public;

CREATE OR REPLACE FUNCTION device_em.fn_energy_total_log_batch(
    p_limit        INTEGER,
    p_held_devices INTEGER[],
    p_held_to      BIGINT[]
)
RETURNS TABLE (ids BIGINT[], device INTEGER, day TEXT)
LANGUAGE sql
STABLE
AS $$
    SELECT g.ids, g.device, to_char(g.day, 'YYYY-MM-DD')
      FROM (SELECT array_agg(l.id) AS ids, l.device, l.day,
                   row_number() OVER (PARTITION BY d.organization_id ORDER BY l.day DESC, l.device) AS turn
              FROM device_em.energy_total_log l
              LEFT JOIN device.list d ON d.id = l.device
              LEFT JOIN (SELECT h.device, to_timestamp(min(h.held_to)) AS held_to
                           FROM unnest(p_held_devices, p_held_to) AS h(device, held_to)
                          GROUP BY h.device) b ON b.device = l.device
             GROUP BY l.device, l.day, d.organization_id, b.held_to
            HAVING min(l.logged_at) <= now() - INTERVAL '1 day'
                OR ((b.held_to IS NULL OR (l.day + 1)::TIMESTAMP AT TIME ZONE 'UTC' <= b.held_to)
                    -- Probes the stage's (device, channel, id) index by device.
                    AND NOT EXISTS (
                        SELECT 1
                          FROM device_em.em_history_stage s
                         WHERE s.device = l.device
                           AND s.span && tstzrange(l.day::TIMESTAMP AT TIME ZONE 'UTC',
                                                   (l.day + 1)::TIMESTAMP AT TIME ZONE 'UTC')))) g
     ORDER BY g.turn, g.day DESC, g.device
     LIMIT p_limit;
$$;
--------------DOWN
SET search_path TO device_em, public;

CREATE OR REPLACE FUNCTION device_em.fn_energy_total_log_batch(
    p_limit        INTEGER,
    p_held_devices INTEGER[],
    p_held_to      BIGINT[]
)
RETURNS TABLE (ids BIGINT[], device INTEGER, day TEXT)
LANGUAGE sql
STABLE
AS $$
    SELECT g.ids, g.device, to_char(g.day, 'YYYY-MM-DD')
      FROM (SELECT array_agg(l.id) AS ids, l.device, l.day,
                   row_number() OVER (PARTITION BY d.organization_id ORDER BY l.day DESC, l.device) AS turn
              FROM device_em.energy_total_log l
              LEFT JOIN device.list d ON d.id = l.device
              LEFT JOIN (SELECT h.device, to_timestamp(min(h.held_to)) AS held_to
                           FROM unnest(p_held_devices, p_held_to) AS h(device, held_to)
                          GROUP BY h.device) b ON b.device = l.device
             GROUP BY l.device, l.day, d.organization_id, b.held_to
            HAVING b.held_to IS NULL
                OR (l.day + 1)::TIMESTAMP AT TIME ZONE 'UTC' <= b.held_to
                OR min(l.logged_at) <= now() - INTERVAL '1 day') g
     ORDER BY g.turn, g.day DESC, g.device
     LIMIT p_limit;
$$;
