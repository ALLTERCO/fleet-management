--------------UP
-- A repair waits for its staged history; current billing days and old notes remain eligible.
SET search_path TO device_em, public;

-- Unknown legacy age must not delay a queued repair.
ALTER TABLE device_em.energy_cost_log
    ADD COLUMN IF NOT EXISTS logged_at TIMESTAMPTZ NOT NULL DEFAULT '-infinity'::TIMESTAMPTZ;
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_attribute
         WHERE attrelid = 'device_em.energy_cost_log'::regclass
           AND attname = 'logged_at' AND NOT attisdropped
           AND atttypid = 'timestamptz'::regtype AND attnotnull
           AND attgenerated = '' AND attidentity = ''
    ) THEN
        RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'ENERGY_COST_LOG_AGE_SCHEMA_INVALID';
    END IF;
END;
$$;
ALTER TABLE device_em.energy_cost_log ALTER COLUMN logged_at SET DEFAULT now();

CREATE OR REPLACE FUNCTION device_em.fn_energy_cost_log_batch(
    p_limit      INTEGER,
    p_fresh_from TIMESTAMPTZ
)
RETURNS TABLE (ids BIGINT[], device INTEGER, day TEXT)
LANGUAGE sql
STABLE
AS $$
    SELECT g.ids, g.device, to_char(g.day, 'YYYY-MM-DD')
      FROM (SELECT array_agg(l.id) AS ids, l.device, l.day,
                   row_number() OVER (PARTITION BY d.organization_id ORDER BY l.day DESC, l.device) AS turn
              FROM device_em.energy_cost_log l
              LEFT JOIN device.list d ON d.id = l.device
             GROUP BY l.device, l.day, d.organization_id
            HAVING p_fresh_from IS NULL
                OR (l.day + 1)::TIMESTAMP AT TIME ZONE 'UTC' > p_fresh_from
                OR min(l.logged_at) <= now() - INTERVAL '1 day'
                OR NOT EXISTS (
                    SELECT 1
                      FROM device_em.em_history_stage s
                     WHERE s.device = l.device
                       AND s.span && tstzrange(l.day::TIMESTAMP AT TIME ZONE 'UTC',
                                               (l.day + 1)::TIMESTAMP AT TIME ZONE 'UTC'))) g
     ORDER BY g.turn, g.day DESC, g.device
     LIMIT p_limit;
$$;

--------------DOWN
SET search_path TO device_em, public;

DROP FUNCTION IF EXISTS device_em.fn_energy_cost_log_batch(INTEGER, TIMESTAMPTZ);
ALTER TABLE device_em.energy_cost_log DROP COLUMN IF EXISTS logged_at;
