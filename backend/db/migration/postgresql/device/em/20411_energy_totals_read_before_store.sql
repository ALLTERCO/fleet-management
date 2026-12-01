--------------UP
-- Energy.Query stats: a window mostly outside the stored totals reads the 15-minute rows alone, and the waiting
-- (device, day) pairs read in one call, so the stored read is never slower than the 15-minute read it replaces.
SET search_path TO device_em, public;

-- Same rows, order and page as fn_report_stats_rollup_paged; p_shadow adds that function's rows from the same snapshot.
CREATE OR REPLACE FUNCTION device_em.fn_energy_totals_stats_paged(
    p_devices           INTEGER[],
    p_from              TIMESTAMPTZ,
    p_to                TIMESTAMPTZ,
    p_tags              VARCHAR(30)[],
    p_bucket            TEXT,
    p_per_device        BOOLEAN,
    p_limit             INTEGER,
    p_offset            INTEGER,
    p_commodity         TEXT,
    p_electrical_source TEXT,
    p_shadow            BOOLEAN
)
RETURNS TABLE (
    kind      TEXT,
    bucket    TIMESTAMPTZ,
    device    INTEGER,
    tag       VARCHAR(30),
    agg_value DOUBLE PRECISION,
    domain    VARCHAR(16),
    reason    TEXT
)
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_from        TIMESTAMP;
    v_to          TIMESTAMP;
    v_h0          TIMESTAMPTZ;
    v_h1          TIMESTAMPTZ;
    v_d0          TIMESTAMPTZ;
    v_d1          TIMESTAMPTZ;
    v_m0          TIMESTAMPTZ;
    v_m1          TIMESTAMPTZ;
    v_wait_device INTEGER[] := '{}';
    v_wait_day    DATE[]    := '{}';
    v_wait_ids    INTEGER[] := '{}';
    v_wait_from   TIMESTAMPTZ;
    v_wait_to     TIMESTAMPTZ;
    v_reason      TEXT := 'stored';
BEGIN
    IF p_bucket IS NULL OR p_bucket NOT IN ('1 hour', '1 day', '1 month') THEN
        RAISE EXCEPTION 'ENERGY_TOTALS_BUCKET_INVALID' USING ERRCODE = '22023';
    END IF;
    -- The stored part of the window as UTC wall time, where month and day arithmetic ignores the session time zone.
    SELECT GREATEST(p_from, w.stored_from) AT TIME ZONE 'UTC', LEAST(p_to, w.complete_to) AT TIME ZONE 'UTC'
      INTO v_from, v_to
      FROM device_em.energy_total_watermark w
     WHERE w.stored_from IS NOT NULL AND w.complete_to IS NOT NULL;
    -- Whole buckets of each grain: the first start at or after v_from, the last end at or before v_to.
    v_h0 := date_trunc('hour', v_from + INTERVAL '1 hour' - INTERVAL '1 microsecond') AT TIME ZONE 'UTC';
    v_h1 := date_trunc('hour', v_to) AT TIME ZONE 'UTC';
    v_d0 := date_trunc('day', v_from + INTERVAL '1 day' - INTERVAL '1 microsecond') AT TIME ZONE 'UTC';
    v_d1 := date_trunc('day', v_to) AT TIME ZONE 'UTC';
    v_m0 := date_trunc('month', v_from + INTERVAL '1 month' - INTERVAL '1 microsecond') AT TIME ZONE 'UTC';
    v_m1 := date_trunc('month', v_to) AT TIME ZONE 'UTC';

    -- Its 15-minute part costs about what the whole window does, so a window with less stored than live time reads that alone.
    IF v_h0 IS NULL OR v_h0 >= v_h1
       OR v_h0 - p_from + GREATEST(LEAST(p_to, now()) - v_h1, INTERVAL '0') > v_h1 - v_h0 THEN
        v_reason := 'horizon';
    ELSE
        -- A grain coarser than the output bucket, or with no whole bucket, collapses to an empty range inside the finer one.
        IF p_bucket = '1 hour' OR v_d0 >= v_d1 THEN
            v_d0 := v_h0; v_d1 := v_h0;
        END IF;
        IF p_bucket <> '1 month' OR v_m0 >= v_m1 THEN
            v_m0 := v_d0; v_m1 := v_d0;
        END IF;
        -- Stored totals hold a bound owner and its source each in full; only their joint 15-minute read drops the represented channels.
        SELECT COALESCE(array_agg(x.device), '{}'), COALESCE(array_agg(x.day), '{}')
          INTO v_wait_device, v_wait_day
          FROM (SELECT DISTINCT o.device, g.day::DATE AS day
                  FROM device.virtual_energy_binding_projection b
                 CROSS JOIN LATERAL unnest(ARRAY[b.virtual_device_list_id, b.source_device_list_id]) o(device)
                 CROSS JOIN LATERAL generate_series(
                         date_trunc('day', GREATEST(b.effective_from, v_h0) AT TIME ZONE 'UTC'),
                         (LEAST(COALESCE(b.effective_to, 'infinity'::TIMESTAMPTZ), v_h1) - INTERVAL '1 microsecond') AT TIME ZONE 'UTC',
                         INTERVAL '1 day') g(day)
                 WHERE b.virtual_device_list_id = ANY(p_devices)
                   AND b.source_device_list_id = ANY(p_devices)
                   AND b.effective_from < v_h1
                   AND COALESCE(b.effective_to, 'infinity'::TIMESTAMPTZ) > v_h0) x;
        IF cardinality(v_wait_device) = (SELECT count(DISTINCT d.id) FROM unnest(p_devices) d(id))
                * (((v_h1 - INTERVAL '1 microsecond') AT TIME ZONE 'UTC')::DATE - (v_h0 AT TIME ZONE 'UTC')::DATE + 1) THEN
            v_reason := 'devices';
        END IF;
        -- One read over every waiting device's days, with bounds the planner sees, so it prunes chunks once; per-day calls planned every chunk.
        SELECT COALESCE(array_agg(DISTINCT w.device), '{}'),
               COALESCE(GREATEST(min(w.day)::TIMESTAMP AT TIME ZONE 'UTC', v_h0), v_h0),
               COALESCE(LEAST((max(w.day) + 1)::TIMESTAMP AT TIME ZONE 'UTC', v_h1), v_h0)
          INTO v_wait_ids, v_wait_from, v_wait_to
          FROM unnest(v_wait_device, v_wait_day) AS w(device, day);
    END IF;

    RETURN QUERY SELECT 'plan'::TEXT, NULL::TIMESTAMPTZ, NULL::INTEGER, NULL::VARCHAR(30),
                        NULL::DOUBLE PRECISION, NULL::VARCHAR(16), v_reason;
    IF v_reason <> 'stored' THEN
        -- The 15-minute read itself: same rows and plan, none of the split's work.
        RETURN QUERY
        SELECT 'row'::TEXT, o.bucket, o.device, o.tag::VARCHAR(30), o.agg_value, o.domain::VARCHAR(16), NULL::TEXT
          FROM device_em.fn_report_stats_rollup_paged(p_devices, p_from, p_to, p_tags, p_bucket, p_per_device,
                                                      p_limit, p_offset, p_commodity, p_electrical_source) o;
    ELSE

    -- Each part's own range test is a one-time filter, so an empty range skips its index searches over every device.
    -- Nested half-open ranges, each source row once: months [m0,m1), days [d0,m0)+[m1,d1), hours [h0,d0)+[d1,h1), 15-minute rows outside [h0,h1);
    -- inside [h0,h1) a waiting (device, day) reads its 15-minute rows, and a month holding one reads its other days from energy_1d;
    -- with no waiting pair, the normal case, the cardinality tests skip every anti-join and that month split.
    RETURN QUERY
    WITH w AS (
        SELECT * FROM unnest(v_wait_device, v_wait_day) AS w(device, day)
    ), wm AS (
        SELECT DISTINCT w.device, date_trunc('month', w.day::TIMESTAMP) AS month FROM w
    ), s AS (
        SELECT r.bucket, r.device, r.tag, r.domain, r.sum_val, r.sample_count, r.min_val, r.max_val,
               r.commodity, r.electrical_source
          FROM device_em.fn_energy_15min_rows(p_devices, p_from, v_h0, p_tags) r
         WHERE p_from < v_h0
        UNION ALL
        SELECT r.bucket, r.device, r.tag, r.domain, r.sum_val, r.sample_count, r.min_val, r.max_val,
               r.commodity, r.electrical_source
          FROM device_em.fn_energy_15min_rows(p_devices, v_h1, p_to, p_tags) r
         WHERE v_h1 < p_to
        UNION ALL
        SELECT r.bucket, r.device, r.tag, r.domain, r.sum_val, r.sample_count, r.min_val, r.max_val,
               r.commodity, r.electrical_source
          FROM device_em.fn_energy_15min_rows(v_wait_ids, v_wait_from, v_wait_to, p_tags) r
         WHERE v_wait_from < v_wait_to
           AND EXISTS (SELECT 1 FROM w WHERE w.device = r.device AND w.day = (r.bucket AT TIME ZONE 'UTC')::DATE)
        UNION ALL
        SELECT t.bucket, t.device, t.tag, t.domain, t.sum_val, t.sample_count, t.min_val, t.max_val,
               t.commodity, t.electrical_source
          FROM device_em.energy_1h t
         WHERE t.device = ANY(p_devices) AND t.tag = ANY(p_tags)
           AND t.bucket >= v_h0 AND t.bucket < v_d0 AND v_h0 < v_d0
           AND (cardinality(v_wait_device) = 0 OR NOT EXISTS (SELECT 1 FROM w WHERE w.device = t.device AND w.day = (t.bucket AT TIME ZONE 'UTC')::DATE))
        UNION ALL
        SELECT t.bucket, t.device, t.tag, t.domain, t.sum_val, t.sample_count, t.min_val, t.max_val,
               t.commodity, t.electrical_source
          FROM device_em.energy_1h t
         WHERE t.device = ANY(p_devices) AND t.tag = ANY(p_tags)
           AND t.bucket >= v_d1 AND t.bucket < v_h1 AND v_d1 < v_h1
           AND (cardinality(v_wait_device) = 0 OR NOT EXISTS (SELECT 1 FROM w WHERE w.device = t.device AND w.day = (t.bucket AT TIME ZONE 'UTC')::DATE))
        UNION ALL
        SELECT t.bucket, t.device, t.tag, t.domain, t.sum_val, t.sample_count, t.min_val, t.max_val,
               t.commodity, t.electrical_source
          FROM device_em.energy_1d t
         WHERE t.device = ANY(p_devices) AND t.tag = ANY(p_tags)
           AND t.bucket >= v_d0 AND t.bucket < v_m0 AND v_d0 < v_m0
           AND (cardinality(v_wait_device) = 0 OR NOT EXISTS (SELECT 1 FROM w WHERE w.device = t.device AND w.day = (t.bucket AT TIME ZONE 'UTC')::DATE))
        UNION ALL
        SELECT t.bucket, t.device, t.tag, t.domain, t.sum_val, t.sample_count, t.min_val, t.max_val,
               t.commodity, t.electrical_source
          FROM device_em.energy_1d t
         WHERE t.device = ANY(p_devices) AND t.tag = ANY(p_tags)
           AND t.bucket >= v_m1 AND t.bucket < v_d1 AND v_m1 < v_d1
           AND (cardinality(v_wait_device) = 0 OR NOT EXISTS (SELECT 1 FROM w WHERE w.device = t.device AND w.day = (t.bucket AT TIME ZONE 'UTC')::DATE))
        UNION ALL
        SELECT t.bucket, t.device, t.tag, t.domain, t.sum_val, t.sample_count, t.min_val, t.max_val,
               t.commodity, t.electrical_source
          FROM device_em.energy_1d t
          JOIN wm ON wm.device = t.device AND wm.month = date_trunc('month', t.bucket AT TIME ZONE 'UTC')
         WHERE t.bucket >= v_m0 AND t.bucket < v_m1 AND v_m0 < v_m1 AND cardinality(v_wait_device) > 0 AND t.tag = ANY(p_tags)
           AND NOT EXISTS (SELECT 1 FROM w WHERE w.device = t.device AND w.day = (t.bucket AT TIME ZONE 'UTC')::DATE)
        UNION ALL
        SELECT t.bucket, t.device, t.tag, t.domain, t.sum_val, t.sample_count, t.min_val, t.max_val,
               t.commodity, t.electrical_source
          FROM device_em.energy_1mo t
         WHERE t.device = ANY(p_devices) AND t.tag = ANY(p_tags)
           AND t.bucket >= v_m0 AND t.bucket < v_m1 AND v_m0 < v_m1
           AND (cardinality(v_wait_device) = 0 OR NOT EXISTS (SELECT 1 FROM wm WHERE wm.device = t.device AND wm.month = t.bucket AT TIME ZONE 'UTC'))
    )
    SELECT 'row'::TEXT, time_bucket(p_bucket::INTERVAL, s.bucket), CASE WHEN p_per_device THEN s.device ELSE 0 END, s.tag,
           CASE device_em.fn_stats_tag_aggregation(s.tag)
               WHEN 'sum' THEN CAST(SUM(s.sum_val::NUMERIC) AS DOUBLE PRECISION)
               WHEN 'min' THEN CAST(MIN(s.min_val) AS DOUBLE PRECISION)
               WHEN 'max' THEN CAST(MAX(s.max_val) AS DOUBLE PRECISION)
               ELSE CAST(SUM(s.sum_val::NUMERIC) / NULLIF(SUM(s.sample_count), 0) AS DOUBLE PRECISION)
           END,
           s.domain, NULL::TEXT
      FROM s
     WHERE (p_commodity IS NULL OR s.commodity = p_commodity)
       AND (p_electrical_source IS NULL OR s.electrical_source IS NOT DISTINCT FROM p_electrical_source)
     GROUP BY 2, 3, 4, s.domain
     ORDER BY 2, 3, 4, s.domain
    OFFSET COALESCE(p_offset, 0)
     LIMIT p_limit;
    END IF;

    IF p_shadow THEN
        RETURN QUERY
        SELECT 'old'::TEXT, o.bucket, o.device, o.tag::VARCHAR(30), o.agg_value, o.domain::VARCHAR(16), NULL::TEXT
          FROM device_em.fn_report_stats_rollup_paged(p_devices, p_from, p_to, p_tags, p_bucket, p_per_device,
                                                      p_limit, p_offset, p_commodity, p_electrical_source) o
         ORDER BY o.bucket, o.device, o.tag, o.domain;
    END IF;
END;
$$;

--------------DOWN
-- Energy.Query stats from the coarsest stored UTC grain that holds each part of the window whole: months, then days, then hours; the 15-minute rows for the rest.
SET search_path TO device_em, public;

-- Same rows, order and page as fn_report_stats_rollup_paged; p_shadow adds that function's rows from the same snapshot.
CREATE OR REPLACE FUNCTION device_em.fn_energy_totals_stats_paged(
    p_devices           INTEGER[],
    p_from              TIMESTAMPTZ,
    p_to                TIMESTAMPTZ,
    p_tags              VARCHAR(30)[],
    p_bucket            TEXT,
    p_per_device        BOOLEAN,
    p_limit             INTEGER,
    p_offset            INTEGER,
    p_commodity         TEXT,
    p_electrical_source TEXT,
    p_shadow            BOOLEAN
)
RETURNS TABLE (
    kind      TEXT,
    bucket    TIMESTAMPTZ,
    device    INTEGER,
    tag       VARCHAR(30),
    agg_value DOUBLE PRECISION,
    domain    VARCHAR(16),
    reason    TEXT
)
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_from        TIMESTAMP;
    v_to          TIMESTAMP;
    v_h0          TIMESTAMPTZ;
    v_h1          TIMESTAMPTZ;
    v_d0          TIMESTAMPTZ;
    v_d1          TIMESTAMPTZ;
    v_m0          TIMESTAMPTZ;
    v_m1          TIMESTAMPTZ;
    v_wait_device INTEGER[] := '{}';
    v_wait_day    DATE[]    := '{}';
    v_reason      TEXT := 'stored';
BEGIN
    IF p_bucket IS NULL OR p_bucket NOT IN ('1 hour', '1 day', '1 month') THEN
        RAISE EXCEPTION 'ENERGY_TOTALS_BUCKET_INVALID' USING ERRCODE = '22023';
    END IF;
    -- The stored part of the window as UTC wall time, where month and day arithmetic ignores the session time zone.
    SELECT GREATEST(p_from, w.stored_from) AT TIME ZONE 'UTC', LEAST(p_to, w.complete_to) AT TIME ZONE 'UTC'
      INTO v_from, v_to
      FROM device_em.energy_total_watermark w
     WHERE w.stored_from IS NOT NULL AND w.complete_to IS NOT NULL;
    -- Whole buckets of each grain: the first start at or after v_from, the last end at or before v_to.
    v_h0 := date_trunc('hour', v_from + INTERVAL '1 hour' - INTERVAL '1 microsecond') AT TIME ZONE 'UTC';
    v_h1 := date_trunc('hour', v_to) AT TIME ZONE 'UTC';
    v_d0 := date_trunc('day', v_from + INTERVAL '1 day' - INTERVAL '1 microsecond') AT TIME ZONE 'UTC';
    v_d1 := date_trunc('day', v_to) AT TIME ZONE 'UTC';
    v_m0 := date_trunc('month', v_from + INTERVAL '1 month' - INTERVAL '1 microsecond') AT TIME ZONE 'UTC';
    v_m1 := date_trunc('month', v_to) AT TIME ZONE 'UTC';

    IF v_h0 IS NULL OR v_h0 >= v_h1 THEN
        v_reason := 'horizon';
        v_h0 := p_to; v_h1 := p_to; v_d0 := p_to; v_d1 := p_to; v_m0 := p_to; v_m1 := p_to;
    ELSE
        -- A grain coarser than the output bucket, or with no whole bucket, collapses to an empty range inside the finer one.
        IF p_bucket = '1 hour' OR v_d0 >= v_d1 THEN
            v_d0 := v_h0; v_d1 := v_h0;
        END IF;
        IF p_bucket <> '1 month' OR v_m0 >= v_m1 THEN
            v_m0 := v_d0; v_m1 := v_d0;
        END IF;
        -- Stored totals hold a bound owner and its source each in full; only their joint 15-minute read drops the represented channels.
        SELECT COALESCE(array_agg(x.device), '{}'), COALESCE(array_agg(x.day), '{}')
          INTO v_wait_device, v_wait_day
          FROM (SELECT DISTINCT o.device, g.day::DATE AS day
                  FROM device.virtual_energy_binding_projection b
                 CROSS JOIN LATERAL unnest(ARRAY[b.virtual_device_list_id, b.source_device_list_id]) o(device)
                 CROSS JOIN LATERAL generate_series(
                         date_trunc('day', GREATEST(b.effective_from, v_h0) AT TIME ZONE 'UTC'),
                         (LEAST(COALESCE(b.effective_to, 'infinity'::TIMESTAMPTZ), v_h1) - INTERVAL '1 microsecond') AT TIME ZONE 'UTC',
                         INTERVAL '1 day') g(day)
                 WHERE b.virtual_device_list_id = ANY(p_devices)
                   AND b.source_device_list_id = ANY(p_devices)
                   AND b.effective_from < v_h1
                   AND COALESCE(b.effective_to, 'infinity'::TIMESTAMPTZ) > v_h0) x;
        IF cardinality(v_wait_device) = (SELECT count(DISTINCT d.id) FROM unnest(p_devices) d(id))
                * (((v_h1 - INTERVAL '1 microsecond') AT TIME ZONE 'UTC')::DATE - (v_h0 AT TIME ZONE 'UTC')::DATE + 1) THEN
            v_reason := 'devices';
        END IF;
    END IF;

    RETURN QUERY SELECT 'plan'::TEXT, NULL::TIMESTAMPTZ, NULL::INTEGER, NULL::VARCHAR(30),
                        NULL::DOUBLE PRECISION, NULL::VARCHAR(16), v_reason;

    -- Each part's own range test is a one-time filter, so an empty range skips its index searches over every device.
    -- Nested half-open ranges, each source row once: months [m0,m1), days [d0,m0)+[m1,d1), hours [h0,d0)+[d1,h1), 15-minute rows outside [h0,h1);
    -- inside [h0,h1) a waiting (device, day) reads its 15-minute rows, and a month holding one reads its other days from energy_1d;
    -- with no waiting pair, the normal case, the cardinality tests skip every anti-join and that month split.
    RETURN QUERY
    WITH w AS (
        SELECT * FROM unnest(v_wait_device, v_wait_day) AS w(device, day)
    ), wm AS (
        SELECT DISTINCT w.device, date_trunc('month', w.day::TIMESTAMP) AS month FROM w
    ), s AS (
        SELECT r.bucket, r.device, r.tag, r.domain, r.sum_val, r.sample_count, r.min_val, r.max_val,
               r.commodity, r.electrical_source
          FROM device_em.fn_energy_15min_rows(p_devices, p_from, v_h0, p_tags) r
         WHERE p_from < v_h0
        UNION ALL
        SELECT r.bucket, r.device, r.tag, r.domain, r.sum_val, r.sample_count, r.min_val, r.max_val,
               r.commodity, r.electrical_source
          FROM device_em.fn_energy_15min_rows(p_devices, v_h1, p_to, p_tags) r
         WHERE v_h1 < p_to
        UNION ALL
        SELECT r.bucket, r.device, r.tag, r.domain, r.sum_val, r.sample_count, r.min_val, r.max_val,
               r.commodity, r.electrical_source
          FROM (SELECT w.day, array_agg(w.device) AS devices FROM w GROUP BY w.day) g
         CROSS JOIN LATERAL device_em.fn_energy_15min_rows(
                 g.devices,
                 GREATEST(g.day::TIMESTAMP AT TIME ZONE 'UTC', v_h0),
                 LEAST((g.day + 1)::TIMESTAMP AT TIME ZONE 'UTC', v_h1),
                 p_tags) r
        UNION ALL
        SELECT t.bucket, t.device, t.tag, t.domain, t.sum_val, t.sample_count, t.min_val, t.max_val,
               t.commodity, t.electrical_source
          FROM device_em.energy_1h t
         WHERE t.device = ANY(p_devices) AND t.tag = ANY(p_tags)
           AND t.bucket >= v_h0 AND t.bucket < v_d0 AND v_h0 < v_d0
           AND (cardinality(v_wait_device) = 0 OR NOT EXISTS (SELECT 1 FROM w WHERE w.device = t.device AND w.day = (t.bucket AT TIME ZONE 'UTC')::DATE))
        UNION ALL
        SELECT t.bucket, t.device, t.tag, t.domain, t.sum_val, t.sample_count, t.min_val, t.max_val,
               t.commodity, t.electrical_source
          FROM device_em.energy_1h t
         WHERE t.device = ANY(p_devices) AND t.tag = ANY(p_tags)
           AND t.bucket >= v_d1 AND t.bucket < v_h1 AND v_d1 < v_h1
           AND (cardinality(v_wait_device) = 0 OR NOT EXISTS (SELECT 1 FROM w WHERE w.device = t.device AND w.day = (t.bucket AT TIME ZONE 'UTC')::DATE))
        UNION ALL
        SELECT t.bucket, t.device, t.tag, t.domain, t.sum_val, t.sample_count, t.min_val, t.max_val,
               t.commodity, t.electrical_source
          FROM device_em.energy_1d t
         WHERE t.device = ANY(p_devices) AND t.tag = ANY(p_tags)
           AND t.bucket >= v_d0 AND t.bucket < v_m0 AND v_d0 < v_m0
           AND (cardinality(v_wait_device) = 0 OR NOT EXISTS (SELECT 1 FROM w WHERE w.device = t.device AND w.day = (t.bucket AT TIME ZONE 'UTC')::DATE))
        UNION ALL
        SELECT t.bucket, t.device, t.tag, t.domain, t.sum_val, t.sample_count, t.min_val, t.max_val,
               t.commodity, t.electrical_source
          FROM device_em.energy_1d t
         WHERE t.device = ANY(p_devices) AND t.tag = ANY(p_tags)
           AND t.bucket >= v_m1 AND t.bucket < v_d1 AND v_m1 < v_d1
           AND (cardinality(v_wait_device) = 0 OR NOT EXISTS (SELECT 1 FROM w WHERE w.device = t.device AND w.day = (t.bucket AT TIME ZONE 'UTC')::DATE))
        UNION ALL
        SELECT t.bucket, t.device, t.tag, t.domain, t.sum_val, t.sample_count, t.min_val, t.max_val,
               t.commodity, t.electrical_source
          FROM device_em.energy_1d t
          JOIN wm ON wm.device = t.device AND wm.month = date_trunc('month', t.bucket AT TIME ZONE 'UTC')
         WHERE t.bucket >= v_m0 AND t.bucket < v_m1 AND v_m0 < v_m1 AND cardinality(v_wait_device) > 0 AND t.tag = ANY(p_tags)
           AND NOT EXISTS (SELECT 1 FROM w WHERE w.device = t.device AND w.day = (t.bucket AT TIME ZONE 'UTC')::DATE)
        UNION ALL
        SELECT t.bucket, t.device, t.tag, t.domain, t.sum_val, t.sample_count, t.min_val, t.max_val,
               t.commodity, t.electrical_source
          FROM device_em.energy_1mo t
         WHERE t.device = ANY(p_devices) AND t.tag = ANY(p_tags)
           AND t.bucket >= v_m0 AND t.bucket < v_m1 AND v_m0 < v_m1
           AND (cardinality(v_wait_device) = 0 OR NOT EXISTS (SELECT 1 FROM wm WHERE wm.device = t.device AND wm.month = t.bucket AT TIME ZONE 'UTC'))
    )
    SELECT 'row'::TEXT, time_bucket(p_bucket::INTERVAL, s.bucket), CASE WHEN p_per_device THEN s.device ELSE 0 END, s.tag,
           CASE device_em.fn_stats_tag_aggregation(s.tag)
               WHEN 'sum' THEN CAST(SUM(s.sum_val::NUMERIC) AS DOUBLE PRECISION)
               WHEN 'min' THEN CAST(MIN(s.min_val) AS DOUBLE PRECISION)
               WHEN 'max' THEN CAST(MAX(s.max_val) AS DOUBLE PRECISION)
               ELSE CAST(SUM(s.sum_val::NUMERIC) / NULLIF(SUM(s.sample_count), 0) AS DOUBLE PRECISION)
           END,
           s.domain, NULL::TEXT
      FROM s
     WHERE (p_commodity IS NULL OR s.commodity = p_commodity)
       AND (p_electrical_source IS NULL OR s.electrical_source IS NOT DISTINCT FROM p_electrical_source)
     GROUP BY 2, 3, 4, s.domain
     ORDER BY 2, 3, 4, s.domain
    OFFSET COALESCE(p_offset, 0)
     LIMIT p_limit;

    IF p_shadow THEN
        RETURN QUERY
        SELECT 'old'::TEXT, o.bucket, o.device, o.tag::VARCHAR(30), o.agg_value, o.domain::VARCHAR(16), NULL::TEXT
          FROM device_em.fn_report_stats_rollup_paged(p_devices, p_from, p_to, p_tags, p_bucket, p_per_device,
                                                      p_limit, p_offset, p_commodity, p_electrical_source) o
         ORDER BY o.bucket, o.device, o.tag, o.domain;
    END IF;
END;
$$;

