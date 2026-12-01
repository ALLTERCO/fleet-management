--------------UP
-- Daily counter check: the merged-minutes read names its bucket range, so it plans and reads one day's chunks
-- instead of every energy_15min chunk. Same rows: the join already kept only buckets in that range.
CREATE OR REPLACE FUNCTION device_em.fn_em_counter_day_compare(
    p_device        INT,
    p_channel       INT,
    p_from          TIMESTAMPTZ,
    p_to            TIMESTAMPTZ,
    p_tolerance_pct DOUBLE PRECISION
)
RETURNS TEXT
LANGUAGE plpgsql
AS $$
DECLARE
    v_c       RECORD;
    v_inside  DOUBLE PRECISION;
    v_edges   DOUBLE PRECISION;
    v_counter DOUBLE PRECISION;
    v_bridge  DOUBLE PRECISION;
    v_slack   DOUBLE PRECISION;
    v_tol     DOUBLE PRECISION;
    v_reason  TEXT;
    v_unknown BOOLEAN;
    v_status  TEXT := 'compared';
    v_tags    VARCHAR(30)[] := '{}';
BEGIN
    FOR v_c IN
        SELECT s.tag, s.first_ts, s.last_ts, s.rise_wh, s.break_from, s.break_to
          FROM device_em.fn_em_counter_summary(ARRAY[p_device], p_from, p_to) s
         WHERE s.channel = p_channel
    LOOP
        v_tags := v_tags || v_c.tag;
        -- Without two readings the day's counter energy is not known yet: wait, keep every mark.
        IF v_c.first_ts IS NULL OR v_c.last_ts <= v_c.first_ts THEN
            v_status := 'waiting';
            CONTINUE;
        END IF;
        -- A fall or a meter change is bridged by the stored minutes across it, as the bill does.
        SELECT sum(e.wh), sum(e.uncertainty_wh), bool_or(e.wh IS NULL)
          INTO v_bridge, v_slack, v_unknown
          FROM unnest(v_c.break_from, v_c.break_to) AS b(f, t)
         CROSS JOIN LATERAL device_em.fn_em_span_energy(p_device, p_channel, v_c.tag, b.f, b.t) e;
        IF v_unknown THEN
            v_status := 'waiting';
            CONTINUE;
        END IF;
        v_counter := v_c.rise_wh + COALESCE(v_bridge, 0);
        -- Raw minutes where they exist, else the merged 15-minute block; a part cut by a reading is an edge.
        WITH blocks AS (
            SELECT b.bucket,
                   EXISTS (SELECT 1 FROM device_em.stats st
                            WHERE st.device = p_device AND st.channel = p_channel AND st.tag = v_c.tag
                              AND st.source = 'em_sync' AND st.sample_period IS NOT NULL
                              AND st.ts >= b.bucket AND st.ts < b.bucket + INTERVAL '15 min') AS has_raw
              FROM generate_series(time_bucket(INTERVAL '15 min', v_c.first_ts), v_c.last_ts, INTERVAL '15 min') AS b(bucket)
        ), raw AS (
            SELECT COALESCE(sum(st.val) FILTER (WHERE st.ts >= v_c.first_ts
                                AND st.ts + make_interval(secs => st.sample_period) <= v_c.last_ts), 0) AS inside,
                   COALESCE(sum(st.val) FILTER (WHERE st.ts < v_c.first_ts
                                OR st.ts + make_interval(secs => st.sample_period) > v_c.last_ts), 0) AS edges
              FROM device_em.stats st
             WHERE st.device = p_device AND st.channel = p_channel AND st.tag = v_c.tag
               AND st.source = 'em_sync' AND st.sample_period IS NOT NULL
               AND st.ts >= time_bucket(INTERVAL '15 min', v_c.first_ts) AND st.ts < v_c.last_ts
               AND st.ts + make_interval(secs => st.sample_period) > v_c.first_ts
        ), merged AS (
            SELECT COALESCE(sum(e.sum_val) FILTER (WHERE e.bucket >= v_c.first_ts
                                AND e.bucket + INTERVAL '15 min' <= v_c.last_ts), 0) AS inside,
                   COALESCE(sum(e.sum_val) FILTER (WHERE e.bucket < v_c.first_ts
                                OR e.bucket + INTERVAL '15 min' > v_c.last_ts), 0) AS edges
              FROM blocks b
              JOIN device_em.energy_15min e
                ON e.bucket = b.bucket AND e.device = p_device AND e.channel = p_channel
               AND e.tag = v_c.tag AND e.source_kind = 'em_sync'
               -- A join value cannot exclude chunks; this range lets the planner drop the other days.
               AND e.bucket >= time_bucket(INTERVAL '15 min', v_c.first_ts) AND e.bucket <= v_c.last_ts
             WHERE NOT b.has_raw
        )
        SELECT r.inside + m.inside, r.edges + m.edges + COALESCE(v_slack, 0) INTO v_inside, v_edges
          FROM raw r CROSS JOIN merged m;
        v_tol := p_tolerance_pct / 100 * GREATEST(v_counter, v_inside);
        v_reason := NULL;
        IF v_inside > v_counter + v_tol THEN
            v_reason := 'minutes_over';
        ELSIF v_counter > v_inside + v_edges + v_tol THEN
            -- Time the meter may still hand over is asked for first; time it no longer holds explains nothing.
            v_reason := CASE WHEN EXISTS (
                                 SELECT 1 FROM device_em.em_incomplete_range r
                                  WHERE r.device = p_device AND r.channel = p_channel
                                    AND r.kind = 'missing_records' AND r.resolved_at IS NULL
                                    AND r.reason IS DISTINCT FROM 'not_on_meter'
                                    AND r.range_from < v_c.last_ts AND r.range_to > v_c.first_ts)
                             THEN 'minutes_missing' ELSE 'minutes_short' END;
        END IF;
        IF v_reason IS NULL THEN
            UPDATE device_em.em_incomplete_range r
               SET resolved_at = now()
             WHERE r.device = p_device AND r.channel = p_channel AND r.tag = v_c.tag
               AND r.kind = 'counter_mismatch' AND r.resolved_at IS NULL
               AND device_em.fn_em_counter_day_reason(r.reason)
               AND r.range_from >= p_from AND r.range_from < p_to;
        ELSE
            INSERT INTO device_em.em_incomplete_range
                (device, channel, kind, tag, range_from, range_to, expected_wh, stored_wh, reason)
            VALUES (p_device, p_channel, 'counter_mismatch', v_c.tag, v_c.first_ts, v_c.last_ts,
                    v_counter, v_inside, v_reason)
            ON CONFLICT (device, channel, kind, tag, range_from) WHERE resolved_at IS NULL
            DO UPDATE SET range_to = EXCLUDED.range_to, expected_wh = EXCLUDED.expected_wh,
                          stored_wh = EXCLUDED.stored_wh, reason = EXCLUDED.reason;
        END IF;
    END LOOP;
    -- The summary lists only tags with readings: an energy tag the day stored but the counter did not read is not known yet.
    IF cardinality(v_tags) = 0 OR EXISTS (
        SELECT 1
          FROM (VALUES ('total_act_energy'::VARCHAR(30)), ('total_act_ret_energy'::VARCHAR(30))) AS t(tag)
         WHERE NOT t.tag = ANY(v_tags)
           AND (EXISTS (SELECT 1 FROM device_em.stats st
                         WHERE st.device = p_device AND st.channel = p_channel AND st.tag = t.tag
                           AND st.source = 'em_sync' AND st.ts >= p_from AND st.ts < p_to)
                OR EXISTS (SELECT 1 FROM device_em.energy_15min e
                            WHERE e.device = p_device AND e.channel = p_channel AND e.tag = t.tag
                              AND e.source_kind = 'em_sync' AND e.bucket >= p_from AND e.bucket < p_to))) THEN
        RETURN 'waiting';
    END IF;
    RETURN v_status;
END;
$$;

--------------DOWN
CREATE OR REPLACE FUNCTION device_em.fn_em_counter_day_compare(
    p_device        INT,
    p_channel       INT,
    p_from          TIMESTAMPTZ,
    p_to            TIMESTAMPTZ,
    p_tolerance_pct DOUBLE PRECISION
)
RETURNS TEXT
LANGUAGE plpgsql
AS $$
DECLARE
    v_c       RECORD;
    v_inside  DOUBLE PRECISION;
    v_edges   DOUBLE PRECISION;
    v_counter DOUBLE PRECISION;
    v_bridge  DOUBLE PRECISION;
    v_slack   DOUBLE PRECISION;
    v_tol     DOUBLE PRECISION;
    v_reason  TEXT;
    v_unknown BOOLEAN;
    v_status  TEXT := 'compared';
    v_tags    VARCHAR(30)[] := '{}';
BEGIN
    FOR v_c IN
        SELECT s.tag, s.first_ts, s.last_ts, s.rise_wh, s.break_from, s.break_to
          FROM device_em.fn_em_counter_summary(ARRAY[p_device], p_from, p_to) s
         WHERE s.channel = p_channel
    LOOP
        v_tags := v_tags || v_c.tag;
        -- Without two readings the day's counter energy is not known yet: wait, keep every mark.
        IF v_c.first_ts IS NULL OR v_c.last_ts <= v_c.first_ts THEN
            v_status := 'waiting';
            CONTINUE;
        END IF;
        -- A fall or a meter change is bridged by the stored minutes across it, as the bill does.
        SELECT sum(e.wh), sum(e.uncertainty_wh), bool_or(e.wh IS NULL)
          INTO v_bridge, v_slack, v_unknown
          FROM unnest(v_c.break_from, v_c.break_to) AS b(f, t)
         CROSS JOIN LATERAL device_em.fn_em_span_energy(p_device, p_channel, v_c.tag, b.f, b.t) e;
        IF v_unknown THEN
            v_status := 'waiting';
            CONTINUE;
        END IF;
        v_counter := v_c.rise_wh + COALESCE(v_bridge, 0);
        -- Raw minutes where they exist, else the merged 15-minute block; a part cut by a reading is an edge.
        WITH blocks AS (
            SELECT b.bucket,
                   EXISTS (SELECT 1 FROM device_em.stats st
                            WHERE st.device = p_device AND st.channel = p_channel AND st.tag = v_c.tag
                              AND st.source = 'em_sync' AND st.sample_period IS NOT NULL
                              AND st.ts >= b.bucket AND st.ts < b.bucket + INTERVAL '15 min') AS has_raw
              FROM generate_series(time_bucket(INTERVAL '15 min', v_c.first_ts), v_c.last_ts, INTERVAL '15 min') AS b(bucket)
        ), raw AS (
            SELECT COALESCE(sum(st.val) FILTER (WHERE st.ts >= v_c.first_ts
                                AND st.ts + make_interval(secs => st.sample_period) <= v_c.last_ts), 0) AS inside,
                   COALESCE(sum(st.val) FILTER (WHERE st.ts < v_c.first_ts
                                OR st.ts + make_interval(secs => st.sample_period) > v_c.last_ts), 0) AS edges
              FROM device_em.stats st
             WHERE st.device = p_device AND st.channel = p_channel AND st.tag = v_c.tag
               AND st.source = 'em_sync' AND st.sample_period IS NOT NULL
               AND st.ts >= time_bucket(INTERVAL '15 min', v_c.first_ts) AND st.ts < v_c.last_ts
               AND st.ts + make_interval(secs => st.sample_period) > v_c.first_ts
        ), merged AS (
            SELECT COALESCE(sum(e.sum_val) FILTER (WHERE e.bucket >= v_c.first_ts
                                AND e.bucket + INTERVAL '15 min' <= v_c.last_ts), 0) AS inside,
                   COALESCE(sum(e.sum_val) FILTER (WHERE e.bucket < v_c.first_ts
                                OR e.bucket + INTERVAL '15 min' > v_c.last_ts), 0) AS edges
              FROM blocks b
              JOIN device_em.energy_15min e
                ON e.bucket = b.bucket AND e.device = p_device AND e.channel = p_channel
               AND e.tag = v_c.tag AND e.source_kind = 'em_sync'
             WHERE NOT b.has_raw
        )
        SELECT r.inside + m.inside, r.edges + m.edges + COALESCE(v_slack, 0) INTO v_inside, v_edges
          FROM raw r CROSS JOIN merged m;
        v_tol := p_tolerance_pct / 100 * GREATEST(v_counter, v_inside);
        v_reason := NULL;
        IF v_inside > v_counter + v_tol THEN
            v_reason := 'minutes_over';
        ELSIF v_counter > v_inside + v_edges + v_tol THEN
            -- Time the meter may still hand over is asked for first; time it no longer holds explains nothing.
            v_reason := CASE WHEN EXISTS (
                                 SELECT 1 FROM device_em.em_incomplete_range r
                                  WHERE r.device = p_device AND r.channel = p_channel
                                    AND r.kind = 'missing_records' AND r.resolved_at IS NULL
                                    AND r.reason IS DISTINCT FROM 'not_on_meter'
                                    AND r.range_from < v_c.last_ts AND r.range_to > v_c.first_ts)
                             THEN 'minutes_missing' ELSE 'minutes_short' END;
        END IF;
        IF v_reason IS NULL THEN
            UPDATE device_em.em_incomplete_range r
               SET resolved_at = now()
             WHERE r.device = p_device AND r.channel = p_channel AND r.tag = v_c.tag
               AND r.kind = 'counter_mismatch' AND r.resolved_at IS NULL
               AND device_em.fn_em_counter_day_reason(r.reason)
               AND r.range_from >= p_from AND r.range_from < p_to;
        ELSE
            INSERT INTO device_em.em_incomplete_range
                (device, channel, kind, tag, range_from, range_to, expected_wh, stored_wh, reason)
            VALUES (p_device, p_channel, 'counter_mismatch', v_c.tag, v_c.first_ts, v_c.last_ts,
                    v_counter, v_inside, v_reason)
            ON CONFLICT (device, channel, kind, tag, range_from) WHERE resolved_at IS NULL
            DO UPDATE SET range_to = EXCLUDED.range_to, expected_wh = EXCLUDED.expected_wh,
                          stored_wh = EXCLUDED.stored_wh, reason = EXCLUDED.reason;
        END IF;
    END LOOP;
    -- The summary lists only tags with readings: an energy tag the day stored but the counter did not read is not known yet.
    IF cardinality(v_tags) = 0 OR EXISTS (
        SELECT 1
          FROM (VALUES ('total_act_energy'::VARCHAR(30)), ('total_act_ret_energy'::VARCHAR(30))) AS t(tag)
         WHERE NOT t.tag = ANY(v_tags)
           AND (EXISTS (SELECT 1 FROM device_em.stats st
                         WHERE st.device = p_device AND st.channel = p_channel AND st.tag = t.tag
                           AND st.source = 'em_sync' AND st.ts >= p_from AND st.ts < p_to)
                OR EXISTS (SELECT 1 FROM device_em.energy_15min e
                            WHERE e.device = p_device AND e.channel = p_channel AND e.tag = t.tag
                              AND e.source_kind = 'em_sync' AND e.bucket >= p_from AND e.bucket < p_to))) THEN
        RETURN 'waiting';
    END IF;
    RETURN v_status;
END;
$$;
