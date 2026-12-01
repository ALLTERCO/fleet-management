--------------UP
-- Each sweep call grouped every staged write to find the channels whose oldest write passed the age: a full scan
-- of the queue's wide rows (about 6,700 pages, 36 ms) to build 2 channels, 20% of the sweep's time. It now reads
-- only the writes past the age, by an index on staged_at. A channel has a write past the age exactly when its
-- oldest write is past it, and that write is then its oldest of the ones read, so the channels and their order
-- are the same. Research: report/local-ci/scale-tests/sweep-cut/notes.md.
SET search_path TO device_em, public;

-- The queue holds minutes of writes; the build is a few milliseconds.
CREATE INDEX IF NOT EXISTS device_em__em_history_stage_staged_at
    ON device_em.em_history_stage (staged_at) INCLUDE (device, channel);

CREATE OR REPLACE FUNCTION device_em.fn_em_history_stage_sweep(p_min_age INTERVAL, p_limit INT)
RETURNS INT
LANGUAGE plpgsql
AS $$
DECLARE
    v_dev  INT[];
    v_ch   INT[];
    v_done INT := 0;
BEGIN
    WITH c AS MATERIALIZED (
        SELECT c.device, c.channel, c.first
          FROM (
              SELECT s.device, s.channel, min(s.staged_at) AS first
                FROM device_em.em_history_stage s
               WHERE s.staged_at <= now() - p_min_age
               GROUP BY 1, 2
          ) c
         WHERE NOT EXISTS (
             SELECT 1
               FROM device.list l
               JOIN organization.deletion_lifecycle d
                 ON d.organization_id = l.organization_id
              WHERE l.id = c.device)
    ),
    -- The oldest channels no writer holds: live writers hold many at any time, so the limit counts free ones.
    held AS MATERIALIZED (
        SELECT y.device, y.channel, c.first
          FROM device_em.sync y
          JOIN c
            ON c.device = y.device
           AND c.channel = y.channel
         ORDER BY c.first, y.device, y.channel
         LIMIT p_limit
           FOR UPDATE OF y SKIP LOCKED
    )
    SELECT array_agg(k.device ORDER BY k.device, k.channel), array_agg(k.channel ORDER BY k.device, k.channel)
      INTO v_dev, v_ch
      FROM (
          SELECT h.device, h.channel, h.first FROM held h
          UNION ALL
          SELECT c.device, c.channel, c.first
            FROM c
           WHERE NOT EXISTS (SELECT 1 FROM device_em.sync y WHERE y.device = c.device AND y.channel = c.channel)
           ORDER BY 3
           LIMIT p_limit
      ) k;
    IF v_dev IS NULL THEN
        RETURN 0;
    END IF;
    BEGIN
        -- Every row written below belongs to these devices.
        PERFORM organization.fn_deletion_device_fence(v_dev);
        PERFORM set_config('fm.deletion_fence_window', 'on', true);
        v_done := device_em.fn_em_history_stage_build(
            v_dev, v_ch, array_fill('infinity'::TIMESTAMPTZ, ARRAY[cardinality(v_dev)]));
        PERFORM set_config('fm.deletion_fence_window', '', true);
        RETURN v_done;
    EXCEPTION
        WHEN SQLSTATE '55000' OR SQLSTATE '40001' THEN
            -- An organization started a deletion or move after the check: the others are built one by one.
            FOR i IN 1 .. cardinality(v_dev) LOOP
                v_done := v_done + device_em.fn_em_history_stage_sweep_channel(v_dev[i], v_ch[i]);
            END LOOP;
            RETURN v_done;
        WHEN lock_not_available THEN
            RETURN 0;
    END;
END;
$$;
--------------DOWN
SET search_path TO device_em, public;

CREATE OR REPLACE FUNCTION device_em.fn_em_history_stage_sweep(p_min_age INTERVAL, p_limit INT)
RETURNS INT
LANGUAGE plpgsql
AS $$
DECLARE
    v_dev  INT[];
    v_ch   INT[];
    v_done INT := 0;
BEGIN
    WITH c AS MATERIALIZED (
        SELECT c.device, c.channel, c.first
          FROM (
              SELECT s.device, s.channel, min(s.staged_at) AS first
                FROM device_em.em_history_stage s
               GROUP BY 1, 2
              HAVING min(s.staged_at) <= now() - p_min_age
          ) c
         WHERE NOT EXISTS (
             SELECT 1
               FROM device.list l
               JOIN organization.deletion_lifecycle d
                 ON d.organization_id = l.organization_id
              WHERE l.id = c.device)
    ),
    -- The oldest channels no writer holds: live writers hold many at any time, so the limit counts free ones.
    held AS MATERIALIZED (
        SELECT y.device, y.channel, c.first
          FROM device_em.sync y
          JOIN c
            ON c.device = y.device
           AND c.channel = y.channel
         ORDER BY c.first, y.device, y.channel
         LIMIT p_limit
           FOR UPDATE OF y SKIP LOCKED
    )
    SELECT array_agg(k.device ORDER BY k.device, k.channel), array_agg(k.channel ORDER BY k.device, k.channel)
      INTO v_dev, v_ch
      FROM (
          SELECT h.device, h.channel, h.first FROM held h
          UNION ALL
          SELECT c.device, c.channel, c.first
            FROM c
           WHERE NOT EXISTS (SELECT 1 FROM device_em.sync y WHERE y.device = c.device AND y.channel = c.channel)
           ORDER BY 3
           LIMIT p_limit
      ) k;
    IF v_dev IS NULL THEN
        RETURN 0;
    END IF;
    BEGIN
        -- Every row written below belongs to these devices.
        PERFORM organization.fn_deletion_device_fence(v_dev);
        PERFORM set_config('fm.deletion_fence_window', 'on', true);
        v_done := device_em.fn_em_history_stage_build(
            v_dev, v_ch, array_fill('infinity'::TIMESTAMPTZ, ARRAY[cardinality(v_dev)]));
        PERFORM set_config('fm.deletion_fence_window', '', true);
        RETURN v_done;
    EXCEPTION
        WHEN SQLSTATE '55000' OR SQLSTATE '40001' THEN
            -- An organization started a deletion or move after the check: the others are built one by one.
            FOR i IN 1 .. cardinality(v_dev) LOOP
                v_done := v_done + device_em.fn_em_history_stage_sweep_channel(v_dev[i], v_ch[i]);
            END LOOP;
            RETURN v_done;
        WHEN lock_not_available THEN
            RETURN 0;
    END;
END;
$$;

DROP INDEX IF EXISTS device_em.device_em__em_history_stage_staged_at;
