--------------UP
-- The report's observed peak read every raw reading of the window and ran past the export limit at fleet scale.
SET search_path TO device_em, public;

-- Same answer as fn_device_power_peak where raw exists: stored whole hours, raw for everything else.
CREATE OR REPLACE FUNCTION device_em.fn_device_power_peak_stored(
    p_devices INTEGER[],
    p_from    TIMESTAMP WITH TIME ZONE,
    p_to      TIMESTAMP WITH TIME ZONE
)
RETURNS TABLE (
    device INTEGER,
    peak_w DOUBLE PRECISION
)
LANGUAGE sql STABLE
AS $$
    WITH stored AS (
        -- Whole UTC hours (ceil of the start, floor of the end) that the job has finished.
        SELECT GREATEST(time_bucket('1 hour', p_from - INTERVAL '1 microsecond'),
                        time_bucket('1 hour', w.stored_from - INTERVAL '1 microsecond'))
                   + INTERVAL '1 hour' AS s_from,
               LEAST(time_bucket('1 hour', p_to), time_bucket('1 hour', w.complete_to)) AS s_to
          FROM device_em.energy_total_watermark w
         WHERE w.stored_from IS NOT NULL
           AND w.complete_to IS NOT NULL
    ),
    win AS (
        -- No stored part collapses both ends to p_to, so raw reads the whole window.
        SELECT CASE WHEN st.s_from < st.s_to THEN st.s_from ELSE p_to END AS s_from,
               CASE WHEN st.s_from < st.s_to THEN st.s_to ELSE p_to END AS s_to
          FROM (SELECT 1) one
          LEFT JOIN stored st ON TRUE
    ),
    -- Virtual devices and the sources they represent here change each other's rows, and binding edits are not logged.
    linked AS (
        SELECT d.device
          FROM unnest(p_devices) d(device)
         WHERE EXISTS (
               SELECT 1
                 FROM device.virtual_energy_binding_projection b
                WHERE b.virtual_device_list_id = d.device
                   OR (b.source_device_list_id = d.device
                       AND b.virtual_device_list_id = ANY(p_devices))
         )
    ),
    plain AS (
        SELECT ARRAY(SELECT unnest(p_devices) EXCEPT SELECT l.device FROM linked l) AS ids
    ),
    good AS (
        SELECT k.device, k.bucket, k.peak_w
          FROM device_em.power_peak_1h k, win
         WHERE k.device = ANY((SELECT p.ids FROM plain p)::INTEGER[])
           AND k.bucket >= win.s_from
           AND k.bucket <  win.s_to
           AND NOT EXISTS (
               SELECT 1
                 FROM device_em.energy_total_log l
                WHERE l.device = k.device
                  AND l.day = (k.bucket AT TIME ZONE 'UTC')::DATE
           )
    ),
    -- Stored-part hours without a usable row: logged days, hours with no reading.
    gaps AS (
        SELECT x.device, x.r_from, x.r_to
          FROM (
               SELECT g.device,
                      LAG(g.bucket + INTERVAL '1 hour', 1, win.s_from)
                          OVER (PARTITION BY g.device ORDER BY g.bucket) AS r_from,
                      g.bucket AS r_to
                 FROM good g, win
          ) x
         WHERE x.r_from < x.r_to
        UNION ALL
        SELECT d.device, COALESCE(MAX(g.bucket) + INTERVAL '1 hour', win.s_from), win.s_to
          FROM unnest((SELECT p.ids FROM plain p)) d(device)
         CROSS JOIN win
          LEFT JOIN good g ON g.device = d.device
         GROUP BY d.device, win.s_from, win.s_to
        HAVING COALESCE(MAX(g.bucket) + INTERVAL '1 hour', win.s_from) < win.s_to
    ),
    -- Devices sharing a range share one raw call; the plain set has no binding between its members, so scope is unchanged.
    ranges AS (
        SELECT (SELECT p.ids FROM plain p) AS ids, p_from AS r_from, win.s_from AS r_to FROM win
        UNION ALL
        SELECT (SELECT p.ids FROM plain p), win.s_to, p_to FROM win
        UNION ALL
        SELECT ARRAY(SELECT l.device FROM linked l), p_from, p_to
        UNION ALL
        SELECT array_agg(gp.device), gp.r_from, gp.r_to FROM gaps gp GROUP BY gp.r_from, gp.r_to
    )
    SELECT a.device, MAX(a.peak_w)
      FROM (
           SELECT g.device, g.peak_w FROM good g
           UNION ALL
           SELECT r.device, r.peak_w
             FROM ranges rg
            CROSS JOIN LATERAL device_em.fn_device_power_peak(rg.ids, rg.r_from, rg.r_to) r
            WHERE rg.r_from < rg.r_to
              AND cardinality(rg.ids) > 0
      ) a
     GROUP BY a.device
    HAVING MAX(a.peak_w) IS NOT NULL
     ORDER BY a.device;
$$;
--------------DOWN
SET search_path TO device_em, public;

DROP FUNCTION IF EXISTS device_em.fn_device_power_peak_stored(
    INTEGER[], TIMESTAMP WITH TIME ZONE, TIMESTAMP WITH TIME ZONE);
