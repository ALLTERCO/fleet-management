--------------UP
-- Sensor.Query stored read: a window with no stored part (a bucket finer than an hour, or a window after complete_to)
-- reads the 15-minute rows alone; the split's empty stored reads made it 2 to 3 times slower than that read.
-- A mostly live window keeps the split: measured, it is faster than the 15-minute read from 50 devices up.
SET search_path TO public;

-- fn_numeric_history_paged's rows, order and page, read from the coarsest stored UTC grain that holds each
-- part of the window whole (months, days, hours) and from numeric_15min for the rest. A device with a
-- logged day in the stored part reads numeric_15min for it, so a late row shows before its rebuild.
CREATE OR REPLACE FUNCTION device_sensor.fn_numeric_totals_history(
    p_organization_id VARCHAR(120),
    p_device_ids      INTEGER[],
    p_kind            VARCHAR(24),
    p_source          VARCHAR(12),
    p_from            TIMESTAMPTZ,
    p_to              TIMESTAMPTZ,
    p_bucket          INTERVAL,
    p_limit           INTEGER,
    p_offset          INTEGER DEFAULT 0
)
RETURNS TABLE (
    bucket       TIMESTAMPTZ,
    device_id    INTEGER,
    source       VARCHAR(12),
    channel      SMALLINT,
    sample_count BIGINT,
    avg_value    NUMERIC,
    min_value    NUMERIC,
    max_value    NUMERIC
)
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_devices INTEGER[];
    v_live    INTEGER[] := '{}';
    v_months  INTEGER := (EXTRACT(year FROM p_bucket) * 12 + EXTRACT(month FROM p_bucket))::INTEGER;
    v_seconds NUMERIC := EXTRACT(epoch FROM p_bucket);
    v_from    TIMESTAMP;
    v_to      TIMESTAMP;
    v_h0      TIMESTAMPTZ;
    v_h1      TIMESTAMPTZ;
    v_d0      TIMESTAMPTZ;
    v_d1      TIMESTAMPTZ;
    v_m0      TIMESTAMPTZ;
    v_m1      TIMESTAMPTZ;
BEGIN
    -- The same organization check as fn_numeric_history, made once.
    SELECT COALESCE(array_agg(l.id), '{}') INTO v_devices
      FROM device.list l
     WHERE l.id = ANY(p_device_ids)
       AND (p_organization_id IS NULL OR l.organization_id = p_organization_id);

    -- The stored part of the window as UTC wall time, where month and day arithmetic ignores the session time zone.
    -- LEAST skips NULLs, so an unstarted store must end at -infinity, not at p_to.
    SELECT p_from AT TIME ZONE 'UTC', LEAST(p_to, COALESCE(w.complete_to, '-infinity')) AT TIME ZONE 'UTC'
      INTO v_from, v_to
      FROM device_sensor.numeric_total_watermark w;
    -- Whole buckets of each grain: the first start at or after v_from, the last end at or before v_to.
    v_h0 := date_trunc('hour', v_from + INTERVAL '1 hour' - INTERVAL '1 microsecond') AT TIME ZONE 'UTC';
    v_h1 := date_trunc('hour', v_to) AT TIME ZONE 'UTC';
    v_d0 := date_trunc('day', v_from + INTERVAL '1 day' - INTERVAL '1 microsecond') AT TIME ZONE 'UTC';
    v_d1 := date_trunc('day', v_to) AT TIME ZONE 'UTC';
    v_m0 := date_trunc('month', v_from + INTERVAL '1 month' - INTERVAL '1 microsecond') AT TIME ZONE 'UTC';
    v_m1 := date_trunc('month', v_to) AT TIME ZONE 'UTC';

    -- A stored row may only fall whole into one output bucket: whole months, or whole days or hours since the time_bucket origin.
    IF v_h0 IS NULL OR v_h1 IS NULL OR v_h0 >= v_h1
       OR NOT (v_months > 0 AND p_bucket = make_interval(months => v_months)
               OR v_months = 0 AND v_seconds > 0 AND v_seconds % 3600 = 0) THEN
        -- No stored part: the 15-minute read itself, same rows, organization check and plan, none of the split's empty reads.
        RETURN QUERY
        SELECT * FROM device_sensor.fn_numeric_history_paged(p_organization_id, p_device_ids, p_kind, p_source,
                                                             p_from, p_to, p_bucket, p_limit, p_offset);
        RETURN;
    ELSE
        -- A grain coarser than the output bucket, or with no whole bucket, collapses to an empty range inside the finer one.
        IF v_d0 >= v_d1 OR (v_months = 0 AND v_seconds % 86400 <> 0) THEN
            v_d0 := v_h0; v_d1 := v_h0;
        END IF;
        IF v_m0 >= v_m1 OR v_months = 0 THEN
            v_m0 := v_d0; v_m1 := v_d0;
        END IF;
        SELECT COALESCE(array_agg(DISTINCT l.device), '{}') INTO v_live
          FROM device_sensor.numeric_total_log l
         WHERE l.device = ANY(v_devices)
           AND l.day BETWEEN (v_h0 AT TIME ZONE 'UTC')::DATE
                         AND ((v_h1 - INTERVAL '1 microsecond') AT TIME ZONE 'UTC')::DATE;
    END IF;

    -- Nested half-open ranges, each source row once: months [m0,m1), days [d0,m0)+[m1,d1), hours [h0,d0)+[d1,h1),
    -- 15-minute rows outside [h0,h1), and inside it for a device with a logged day.
    RETURN QUERY
    WITH s AS (
        SELECT r.bucket, r.device, r.source, r.channel, r.sum_val, r.sample_count, r.min_val, r.max_val
          FROM device_sensor.numeric_15min r
         WHERE r.device = ANY(v_devices) AND r.kind = p_kind AND (p_source IS NULL OR r.source = p_source)
           AND r.bucket >= p_from AND r.bucket < v_h0
        UNION ALL
        SELECT r.bucket, r.device, r.source, r.channel, r.sum_val, r.sample_count, r.min_val, r.max_val
          FROM device_sensor.numeric_15min r
         WHERE r.device = ANY(v_devices) AND r.kind = p_kind AND (p_source IS NULL OR r.source = p_source)
           AND r.bucket >= v_h1 AND r.bucket < p_to
        UNION ALL
        SELECT r.bucket, r.device, r.source, r.channel, r.sum_val, r.sample_count, r.min_val, r.max_val
          FROM device_sensor.numeric_15min r
         WHERE r.device = ANY(v_live) AND r.kind = p_kind AND (p_source IS NULL OR r.source = p_source)
           AND r.bucket >= v_h0 AND r.bucket < v_h1
        UNION ALL
        SELECT t.bucket, t.device, t.source, t.channel, t.sum_val, t.sample_count, t.min_val, t.max_val
          FROM device_sensor.numeric_1h t
         WHERE t.device = ANY(v_devices) AND t.device <> ALL(v_live) AND t.kind = p_kind AND (p_source IS NULL OR t.source = p_source)
           AND t.bucket >= v_h0 AND t.bucket < v_d0
        UNION ALL
        SELECT t.bucket, t.device, t.source, t.channel, t.sum_val, t.sample_count, t.min_val, t.max_val
          FROM device_sensor.numeric_1h t
         WHERE t.device = ANY(v_devices) AND t.device <> ALL(v_live) AND t.kind = p_kind AND (p_source IS NULL OR t.source = p_source)
           AND t.bucket >= v_d1 AND t.bucket < v_h1
        UNION ALL
        SELECT t.bucket, t.device, t.source, t.channel, t.sum_val, t.sample_count, t.min_val, t.max_val
          FROM device_sensor.numeric_1d t
         WHERE t.device = ANY(v_devices) AND t.device <> ALL(v_live) AND t.kind = p_kind AND (p_source IS NULL OR t.source = p_source)
           AND t.bucket >= v_d0 AND t.bucket < v_m0
        UNION ALL
        SELECT t.bucket, t.device, t.source, t.channel, t.sum_val, t.sample_count, t.min_val, t.max_val
          FROM device_sensor.numeric_1d t
         WHERE t.device = ANY(v_devices) AND t.device <> ALL(v_live) AND t.kind = p_kind AND (p_source IS NULL OR t.source = p_source)
           AND t.bucket >= v_m1 AND t.bucket < v_d1
        UNION ALL
        SELECT t.bucket, t.device, t.source, t.channel, t.sum_val, t.sample_count, t.min_val, t.max_val
          FROM device_sensor.numeric_1mo t
         WHERE t.device = ANY(v_devices) AND t.device <> ALL(v_live) AND t.kind = p_kind AND (p_source IS NULL OR t.source = p_source)
           AND t.bucket >= v_m0 AND t.bucket < v_m1
    )
    SELECT time_bucket(p_bucket, s.bucket) AS bucket,
           s.device AS device_id,
           s.source,
           s.channel,
           SUM(s.sample_count)::BIGINT AS sample_count,
           (SUM(s.sum_val) / NULLIF(SUM(s.sample_count), 0))::NUMERIC AS avg_value,
           MIN(s.min_val)::NUMERIC AS min_value,
           MAX(s.max_val)::NUMERIC AS max_value
      FROM s
     GROUP BY time_bucket(p_bucket, s.bucket), s.device, s.source, s.channel
     ORDER BY 1, 2, 3, 4 NULLS FIRST
     LIMIT p_limit
    OFFSET GREATEST(p_offset, 0);
END;
$$;
--------------DOWN
SET search_path TO public;

-- fn_numeric_history_paged's rows, order and page, read from the coarsest stored UTC grain that holds each
-- part of the window whole (months, days, hours) and from numeric_15min for the rest. A device with a
-- logged day in the stored part reads numeric_15min for it, so a late row shows before its rebuild.
CREATE OR REPLACE FUNCTION device_sensor.fn_numeric_totals_history(
    p_organization_id VARCHAR(120),
    p_device_ids      INTEGER[],
    p_kind            VARCHAR(24),
    p_source          VARCHAR(12),
    p_from            TIMESTAMPTZ,
    p_to              TIMESTAMPTZ,
    p_bucket          INTERVAL,
    p_limit           INTEGER,
    p_offset          INTEGER DEFAULT 0
)
RETURNS TABLE (
    bucket       TIMESTAMPTZ,
    device_id    INTEGER,
    source       VARCHAR(12),
    channel      SMALLINT,
    sample_count BIGINT,
    avg_value    NUMERIC,
    min_value    NUMERIC,
    max_value    NUMERIC
)
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_devices INTEGER[];
    v_live    INTEGER[] := '{}';
    v_months  INTEGER := (EXTRACT(year FROM p_bucket) * 12 + EXTRACT(month FROM p_bucket))::INTEGER;
    v_seconds NUMERIC := EXTRACT(epoch FROM p_bucket);
    v_from    TIMESTAMP;
    v_to      TIMESTAMP;
    v_h0      TIMESTAMPTZ;
    v_h1      TIMESTAMPTZ;
    v_d0      TIMESTAMPTZ;
    v_d1      TIMESTAMPTZ;
    v_m0      TIMESTAMPTZ;
    v_m1      TIMESTAMPTZ;
BEGIN
    -- The same organization check as fn_numeric_history, made once.
    SELECT COALESCE(array_agg(l.id), '{}') INTO v_devices
      FROM device.list l
     WHERE l.id = ANY(p_device_ids)
       AND (p_organization_id IS NULL OR l.organization_id = p_organization_id);

    -- The stored part of the window as UTC wall time, where month and day arithmetic ignores the session time zone.
    -- LEAST skips NULLs, so an unstarted store must end at -infinity, not at p_to.
    SELECT p_from AT TIME ZONE 'UTC', LEAST(p_to, COALESCE(w.complete_to, '-infinity')) AT TIME ZONE 'UTC'
      INTO v_from, v_to
      FROM device_sensor.numeric_total_watermark w;
    -- Whole buckets of each grain: the first start at or after v_from, the last end at or before v_to.
    v_h0 := date_trunc('hour', v_from + INTERVAL '1 hour' - INTERVAL '1 microsecond') AT TIME ZONE 'UTC';
    v_h1 := date_trunc('hour', v_to) AT TIME ZONE 'UTC';
    v_d0 := date_trunc('day', v_from + INTERVAL '1 day' - INTERVAL '1 microsecond') AT TIME ZONE 'UTC';
    v_d1 := date_trunc('day', v_to) AT TIME ZONE 'UTC';
    v_m0 := date_trunc('month', v_from + INTERVAL '1 month' - INTERVAL '1 microsecond') AT TIME ZONE 'UTC';
    v_m1 := date_trunc('month', v_to) AT TIME ZONE 'UTC';

    -- A stored row may only fall whole into one output bucket: whole months, or whole days or hours since the time_bucket origin.
    IF v_h0 IS NULL OR v_h1 IS NULL OR v_h0 >= v_h1
       OR NOT (v_months > 0 AND p_bucket = make_interval(months => v_months)
               OR v_months = 0 AND v_seconds > 0 AND v_seconds % 3600 = 0) THEN
        v_h0 := p_to; v_h1 := p_to; v_d0 := p_to; v_d1 := p_to; v_m0 := p_to; v_m1 := p_to;
    ELSE
        -- A grain coarser than the output bucket, or with no whole bucket, collapses to an empty range inside the finer one.
        IF v_d0 >= v_d1 OR (v_months = 0 AND v_seconds % 86400 <> 0) THEN
            v_d0 := v_h0; v_d1 := v_h0;
        END IF;
        IF v_m0 >= v_m1 OR v_months = 0 THEN
            v_m0 := v_d0; v_m1 := v_d0;
        END IF;
        SELECT COALESCE(array_agg(DISTINCT l.device), '{}') INTO v_live
          FROM device_sensor.numeric_total_log l
         WHERE l.device = ANY(v_devices)
           AND l.day BETWEEN (v_h0 AT TIME ZONE 'UTC')::DATE
                         AND ((v_h1 - INTERVAL '1 microsecond') AT TIME ZONE 'UTC')::DATE;
    END IF;

    -- Nested half-open ranges, each source row once: months [m0,m1), days [d0,m0)+[m1,d1), hours [h0,d0)+[d1,h1),
    -- 15-minute rows outside [h0,h1), and inside it for a device with a logged day.
    RETURN QUERY
    WITH s AS (
        SELECT r.bucket, r.device, r.source, r.channel, r.sum_val, r.sample_count, r.min_val, r.max_val
          FROM device_sensor.numeric_15min r
         WHERE r.device = ANY(v_devices) AND r.kind = p_kind AND (p_source IS NULL OR r.source = p_source)
           AND r.bucket >= p_from AND r.bucket < v_h0
        UNION ALL
        SELECT r.bucket, r.device, r.source, r.channel, r.sum_val, r.sample_count, r.min_val, r.max_val
          FROM device_sensor.numeric_15min r
         WHERE r.device = ANY(v_devices) AND r.kind = p_kind AND (p_source IS NULL OR r.source = p_source)
           AND r.bucket >= v_h1 AND r.bucket < p_to
        UNION ALL
        SELECT r.bucket, r.device, r.source, r.channel, r.sum_val, r.sample_count, r.min_val, r.max_val
          FROM device_sensor.numeric_15min r
         WHERE r.device = ANY(v_live) AND r.kind = p_kind AND (p_source IS NULL OR r.source = p_source)
           AND r.bucket >= v_h0 AND r.bucket < v_h1
        UNION ALL
        SELECT t.bucket, t.device, t.source, t.channel, t.sum_val, t.sample_count, t.min_val, t.max_val
          FROM device_sensor.numeric_1h t
         WHERE t.device = ANY(v_devices) AND t.device <> ALL(v_live) AND t.kind = p_kind AND (p_source IS NULL OR t.source = p_source)
           AND t.bucket >= v_h0 AND t.bucket < v_d0
        UNION ALL
        SELECT t.bucket, t.device, t.source, t.channel, t.sum_val, t.sample_count, t.min_val, t.max_val
          FROM device_sensor.numeric_1h t
         WHERE t.device = ANY(v_devices) AND t.device <> ALL(v_live) AND t.kind = p_kind AND (p_source IS NULL OR t.source = p_source)
           AND t.bucket >= v_d1 AND t.bucket < v_h1
        UNION ALL
        SELECT t.bucket, t.device, t.source, t.channel, t.sum_val, t.sample_count, t.min_val, t.max_val
          FROM device_sensor.numeric_1d t
         WHERE t.device = ANY(v_devices) AND t.device <> ALL(v_live) AND t.kind = p_kind AND (p_source IS NULL OR t.source = p_source)
           AND t.bucket >= v_d0 AND t.bucket < v_m0
        UNION ALL
        SELECT t.bucket, t.device, t.source, t.channel, t.sum_val, t.sample_count, t.min_val, t.max_val
          FROM device_sensor.numeric_1d t
         WHERE t.device = ANY(v_devices) AND t.device <> ALL(v_live) AND t.kind = p_kind AND (p_source IS NULL OR t.source = p_source)
           AND t.bucket >= v_m1 AND t.bucket < v_d1
        UNION ALL
        SELECT t.bucket, t.device, t.source, t.channel, t.sum_val, t.sample_count, t.min_val, t.max_val
          FROM device_sensor.numeric_1mo t
         WHERE t.device = ANY(v_devices) AND t.device <> ALL(v_live) AND t.kind = p_kind AND (p_source IS NULL OR t.source = p_source)
           AND t.bucket >= v_m0 AND t.bucket < v_m1
    )
    SELECT time_bucket(p_bucket, s.bucket) AS bucket,
           s.device AS device_id,
           s.source,
           s.channel,
           SUM(s.sample_count)::BIGINT AS sample_count,
           (SUM(s.sum_val) / NULLIF(SUM(s.sample_count), 0))::NUMERIC AS avg_value,
           MIN(s.min_val)::NUMERIC AS min_value,
           MAX(s.max_val)::NUMERIC AS max_value
      FROM s
     GROUP BY time_bucket(p_bucket, s.bucket), s.device, s.source, s.channel
     ORDER BY 1, 2, 3, 4 NULLS FIRST
     LIMIT p_limit
    OFFSET GREATEST(p_offset, 0);
END;
$$;
