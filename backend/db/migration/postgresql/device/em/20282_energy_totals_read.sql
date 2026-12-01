--------------UP
-- Energy.Query stats from the stored hourly, daily and monthly totals where they are whole and current; the 15-minute rows for the rest.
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
    v_grain  INTERVAL;
    v_start  TIMESTAMPTZ;
    v_end    TIMESTAMPTZ;
    v_live   INTEGER[] := '{}';
    v_reason TEXT := 'stored';
BEGIN
    IF p_bucket IS NULL OR p_bucket NOT IN ('1 hour', '1 day', '1 month') THEN
        RAISE EXCEPTION 'ENERGY_TOTALS_BUCKET_INVALID' USING ERRCODE = '22023';
    END IF;
    v_grain := p_bucket::INTERVAL;
    -- Whole buckets only, from stored_from up to complete_to; GREATEST and LEAST skip NULLs, so an unstarted store is excluded first.
    SELECT CASE WHEN time_bucket(v_grain, x.f) = x.f THEN x.f ELSE time_bucket(v_grain, x.f) + v_grain END,
           time_bucket(v_grain, x.t)
      INTO v_start, v_end
      FROM (SELECT GREATEST(p_from, w.stored_from) AS f, LEAST(p_to, w.complete_to) AS t
              FROM device_em.energy_total_watermark w
             WHERE w.stored_from IS NOT NULL AND w.complete_to IS NOT NULL) x;
    IF v_start IS NULL OR v_end IS NULL OR v_start >= v_end THEN
        v_reason := 'horizon';
        v_start := p_to;
        v_end := p_to;
    ELSE
        -- A device whose stored rows may not equal its 15-minute rows reads the 15-minute rows.
        SELECT COALESCE(array_agg(DISTINCT x.device), '{}')
          INTO v_live
          FROM (SELECT l.device
                  FROM device_em.energy_total_log l
                 WHERE l.device = ANY(p_devices)
                   AND l.day BETWEEN (v_start AT TIME ZONE 'UTC')::DATE
                                 AND ((v_end - INTERVAL '1 microsecond') AT TIME ZONE 'UTC')::DATE
                UNION ALL
                SELECT k.device FROM device_em.fn_em_unrolled_keys(p_devices, v_start, v_end, p_tags) k
                UNION ALL
                -- Owner with source, so the 15-minute read of only these devices still drops the represented channels.
                SELECT unnest(ARRAY[b.virtual_device_list_id, b.source_device_list_id]) AS device
                  FROM device.virtual_energy_binding_projection b
                 WHERE b.virtual_device_list_id = ANY(p_devices)
                   AND b.source_device_list_id = ANY(p_devices)
                   AND b.effective_from < v_end
                   AND COALESCE(b.effective_to, 'infinity'::TIMESTAMPTZ) > v_start) x;
        IF NOT EXISTS (SELECT 1 FROM unnest(p_devices) d(id) WHERE d.id <> ALL(v_live)) THEN
            v_reason := 'devices';
        END IF;
    END IF;

    RETURN QUERY SELECT 'plan'::TEXT, NULL::TIMESTAMPTZ, NULL::INTEGER, NULL::VARCHAR(30),
                        NULL::DOUBLE PRECISION, NULL::VARCHAR(16), v_reason;

    -- The aggregate is fn_report_stats_rollup_with_15min_by_channel's, over the same rows split by time and device.
    RETURN QUERY
    WITH s AS (
        SELECT r.bucket, r.device, r.tag, r.domain, r.sum_val, r.sample_count, r.min_val, r.max_val,
               r.commodity, r.electrical_source
          FROM device_em.fn_energy_15min_rows(p_devices, p_from, v_start, p_tags) r
        UNION ALL
        SELECT r.bucket, r.device, r.tag, r.domain, r.sum_val, r.sample_count, r.min_val, r.max_val,
               r.commodity, r.electrical_source
          FROM device_em.fn_energy_15min_rows(p_devices, v_end, p_to, p_tags) r
        UNION ALL
        SELECT r.bucket, r.device, r.tag, r.domain, r.sum_val, r.sample_count, r.min_val, r.max_val,
               r.commodity, r.electrical_source
          FROM device_em.fn_energy_15min_rows(v_live, v_start, v_end, p_tags) r
        UNION ALL
        SELECT t.bucket, t.device, t.tag, t.domain, t.sum_val, t.sample_count, t.min_val, t.max_val,
               t.commodity, t.electrical_source
          FROM device_em.energy_1h t
         WHERE p_bucket = '1 hour'
           AND t.device = ANY(p_devices) AND t.device <> ALL(v_live)
           AND t.bucket >= v_start AND t.bucket < v_end AND t.tag = ANY(p_tags)
        UNION ALL
        SELECT t.bucket, t.device, t.tag, t.domain, t.sum_val, t.sample_count, t.min_val, t.max_val,
               t.commodity, t.electrical_source
          FROM device_em.energy_1d t
         WHERE p_bucket = '1 day'
           AND t.device = ANY(p_devices) AND t.device <> ALL(v_live)
           AND t.bucket >= v_start AND t.bucket < v_end AND t.tag = ANY(p_tags)
        UNION ALL
        SELECT t.bucket, t.device, t.tag, t.domain, t.sum_val, t.sample_count, t.min_val, t.max_val,
               t.commodity, t.electrical_source
          FROM device_em.energy_1mo t
         WHERE p_bucket = '1 month'
           AND t.device = ANY(p_devices) AND t.device <> ALL(v_live)
           AND t.bucket >= v_start AND t.bucket < v_end AND t.tag = ANY(p_tags)
    )
    SELECT 'row'::TEXT, time_bucket(v_grain, s.bucket), CASE WHEN p_per_device THEN s.device ELSE 0 END, s.tag,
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

--------------DOWN
SET search_path TO device_em, public;

DROP FUNCTION IF EXISTS device_em.fn_energy_totals_stats_paged(
    INTEGER[], TIMESTAMPTZ, TIMESTAMPTZ, VARCHAR(30)[], TEXT, BOOLEAN, INTEGER, INTEGER, TEXT, TEXT, BOOLEAN
);
