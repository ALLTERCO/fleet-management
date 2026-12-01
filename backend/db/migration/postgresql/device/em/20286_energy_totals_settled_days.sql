--------------UP
-- A meter downloading its history marks the same day once per page; rebuild each such day once, after its bookmark passes the day end.
SET search_path TO device_em, public;

-- now() is stable, so existing rows take the migration time without a table rewrite.
ALTER TABLE device_em.energy_total_log ADD COLUMN IF NOT EXISTS logged_at TIMESTAMPTZ NOT NULL DEFAULT now();

-- Held days stay logged, so they are rebuilt once. The caller lists the meters still sending
-- older records and each one's lowest bookmark; a day waits only for those, a day at most.
DROP FUNCTION IF EXISTS device_em.fn_energy_total_log_batch(INTEGER);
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

--------------DOWN
SET search_path TO device_em, public;

DROP FUNCTION IF EXISTS device_em.fn_energy_total_log_batch(INTEGER, INTEGER[], BIGINT[]);

-- Each organization's newest days in turn, so one tenant's backlog cannot starve the others.
CREATE OR REPLACE FUNCTION device_em.fn_energy_total_log_batch(p_limit INTEGER)
RETURNS TABLE (ids BIGINT[], device INTEGER, day TEXT)
LANGUAGE sql
STABLE
AS $$
    SELECT g.ids, g.device, to_char(g.day, 'YYYY-MM-DD')
      FROM (SELECT array_agg(l.id) AS ids, l.device, l.day,
                   row_number() OVER (PARTITION BY d.organization_id ORDER BY l.day DESC, l.device) AS turn
              FROM device_em.energy_total_log l
              LEFT JOIN device.list d ON d.id = l.device
             GROUP BY l.device, l.day, d.organization_id) g
     ORDER BY g.turn, g.day DESC, g.device
     LIMIT p_limit;
$$;

ALTER TABLE device_em.energy_total_log DROP COLUMN IF EXISTS logged_at;
