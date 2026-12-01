--------------UP
-- The close step reads stored blocks once per call instead of once per block.
SET search_path TO device_em, public;

-- Builds the blocks of each channel from raw: [closed, hi) once, plus closed blocks that got raw minutes (p_rawb).
-- The caller holds the channels' sync rows.
CREATE OR REPLACE FUNCTION device_em.fn_em_close_blocks_v7(
    p_dev    INT[],
    p_ch     INT[],
    p_closed TIMESTAMPTZ[],
    p_hi     TIMESTAMPTZ[],
    p_rawb   tstzmultirange[],
    p_fold   TIMESTAMPTZ
)
RETURNS BIGINT
LANGUAGE plpgsql
SET timescaledb.max_tuples_decompressed_per_dml_transaction TO '0'
AS $$
DECLARE
    v_avail TIMESTAMPTZ;
    v_n     BIGINT;
    v_lo    TIMESTAMPTZ;
    v_hi    TIMESTAMPTZ;
BEGIN
    SELECT source_available_from INTO v_avail FROM device_em.stats_retention WHERE singleton;
    -- Every block built lies between the first cursor or raw block and the last end or raw block.
    SELECT time_bucket(INTERVAL '15 min', LEAST(min(x.closed), min(lower(x.rawb)))),
           GREATEST(max(x.hi), max(upper(x.rawb)))
      INTO v_lo, v_hi
      FROM unnest(p_closed, p_hi, p_rawb) AS x(closed, hi, rawb);
    WITH ch AS (
        SELECT x.device, x.channel, x.hi, x.rawb,
               -- A channel never closed starts at its first raw block.
               COALESCE(x.closed, LEAST(lower(x.rawb), x.hi)) AS lo,
               -- A channel with no cursor and no watermark (push only) gets one at its first raw block.
               COALESCE(GREATEST(x.closed, x.hi), lower(x.rawb)) AS new_closed
          FROM unnest(p_dev, p_ch, p_closed, p_hi, p_rawb) AS x(device, channel, closed, hi, rawb)
    ),
    todo AS (
        -- Open blocks are built wherever they lie: raw kept past the fold edge for them is only dropped once they close.
        SELECT c.device, c.channel, c.new_closed,
               CASE WHEN c.hi > c.lo THEN tstzmultirange(tstzrange(c.lo, c.hi)) ELSE '{}'::tstzmultirange END
               + CASE WHEN c.lo IS NOT NULL
                      THEN COALESCE(c.rawb * tstzmultirange(tstzrange(NULL, c.lo)), '{}'::tstzmultirange)
                      ELSE COALESCE(c.rawb, '{}'::tstzmultirange) END AS spans
          FROM ch c
    ),
    raw AS (
        SELECT t.device, t.channel, st.tag, st.domain, st.phase,
               time_bucket(INTERVAL '15 min', st.ts) AS bucket, st.ts, st.val, st.source, st.sample_period
          FROM todo t
         CROSS JOIN LATERAL unnest(t.spans) AS sp
         CROSS JOIN LATERAL (
             SELECT x.tag, x.domain, x.phase, x.ts, x.val, x.source, x.sample_period
               FROM device_em.stats x
              WHERE x.device = t.device
                AND x.ts >= lower(sp)
                AND x.ts < upper(sp)
                AND x.channel = t.channel
             OFFSET 0
         ) st
    ),
    keys AS (
        SELECT r.device, r.channel, r.tag, r.domain, r.phase, r.bucket,
               array_agg(r.ts) AS ts, array_agg(r.val) AS val,
               array_agg(r.source) AS src, array_agg(r.sample_period) AS per
          FROM raw r
         GROUP BY 1, 2, 3, 4, 5, 6
        -- Live-only keys stay with the rollup worker.
        HAVING bool_or(r.source = 'em_sync')
    ),
    on_disk AS MATERIALIZED (
        -- Stored blocks of these devices, read once; a probe per block paid chunk exclusion each time.
        SELECT e.bucket, e.device, e.tag, e.domain, e.phase, e.channel,
               e.source_kind, e.source_expiry_id, e.minute_mask, e.minute_vals
          FROM device_em.energy_15min e
         WHERE e.bucket >= v_lo AND e.bucket < v_hi
           AND e.device = ANY(p_dev)
    ),
    stored AS (
        SELECT k.*, e.bucket IS NOT NULL AS saved_exists, e.source_kind AS saved_source,
               e.source_expiry_id AS saved_expiry, e.minute_mask AS saved_mask, e.minute_vals AS saved_vals,
               -- Merged history may already hold minutes of this block: raw is added to it, never put in its place.
               k.bucket < COALESCE(p_fold, '-infinity') AND e.bucket IS NOT NULL AS add_only
          FROM keys k
          -- The block key is unique with NULLS NOT DISTINCT, so a block meets at most one row.
          LEFT JOIN on_disk e
            ON e.bucket = k.bucket AND e.device = k.device AND e.tag = k.tag AND e.domain = k.domain
           AND e.phase IS NOT DISTINCT FROM k.phase
           AND e.channel IS NOT DISTINCT FROM k.channel
    ),
    refused AS (
        -- Raw minutes a merged block cannot take are held, as the history merge holds them: a live block,
        -- or a minute the block already counts with another energy value (or as part of a longer record).
        INSERT INTO device_em.em_record_hold
            (device, channel, tag, domain, phase, ts, val, sample_period, source, reason)
        SELECT k.device, k.channel::SMALLINT, k.tag, k.domain, k.phase, r.ts, r.val, r.per, r.src,
               CASE WHEN k.saved_source IS DISTINCT FROM 'em_sync' THEN 'live_block'
                    WHEN k.saved_vals[floor(EXTRACT(EPOCH FROM r.ts - k.bucket) / 60)::INT + 1] IS NULL THEN 'overlap'
                    ELSE 'conflict' END
          FROM stored k
         CROSS JOIN LATERAL unnest(k.ts, k.val, k.src, k.per) AS r(ts, val, src, per)
         WHERE k.add_only
           AND r.src = 'em_sync'
           AND (k.saved_source IS DISTINCT FROM 'em_sync'
                OR (COALESCE(k.saved_mask, 32767) & device_em.fn_em_minute_bits(r.ts, r.per, k.bucket) <> 0
                    AND device_em.fn_em_keeps_minute_vals(k.tag)
                    AND k.saved_vals[floor(EXTRACT(EPOCH FROM r.ts - k.bucket) / 60)::INT + 1]
                        IS DISTINCT FROM r.val))
         ORDER BY 1, 2, 6, 3
        ON CONFLICT DO NOTHING
        RETURNING 1
    ),
    facts AS MATERIALIZED (
        SELECT k.device, k.channel, k.tag, k.domain, k.phase, k.bucket, k.saved_exists, k.saved_source,
               k.saved_expiry, k.saved_mask, k.add_only, b.*, x.expiry
          FROM stored k
          LEFT JOIN LATERAL (
              SELECT array_agg(r.ts ORDER BY r.i) AS ts, array_agg(r.val ORDER BY r.i) AS val,
                     array_agg(r.src ORDER BY r.i) AS src, array_agg(r.per ORDER BY r.i) AS per
                FROM unnest(k.ts, k.val, k.src, k.per) WITH ORDINALITY AS r(ts, val, src, per, i)
               WHERE k.add_only
                 AND COALESCE(k.saved_mask, 32767)
                     & device_em.fn_em_minute_bits(r.ts, r.per, k.bucket) = 0
          ) f ON k.add_only
         CROSS JOIN LATERAL device_em.fn_rollup_bucket_values(
             CASE WHEN k.add_only THEN f.ts ELSE k.ts END, CASE WHEN k.add_only THEN f.val ELSE k.val END,
             CASE WHEN k.add_only THEN f.src ELSE k.src END, CASE WHEN k.add_only THEN f.per ELSE k.per END,
             k.bucket, k.bucket + INTERVAL '15 min') b
         CROSS JOIN LATERAL (
             SELECT COALESCE(max(se.id), 0) AS expiry
               FROM device_em.stats_expiry se
              WHERE se.range_start < k.bucket + INTERVAL '15 min'
                AND se.range_end > k.bucket
         ) x
    ),
    decisions AS MATERIALIZED (
        -- The rollup's own rules, so one block rule holds on both paths.
        SELECT f.*, CASE
            -- Nothing new for a merged block is no work; a live block's minutes went to the hold above.
            WHEN f.add_only THEN CASE WHEN f.saved_source IS DISTINCT FROM 'em_sync' OR f.sample_count = 0 THEN 'skip' ELSE 'add' END
            WHEN f.sample_count = 0 THEN 'missing_input'
            WHEN f.conflict THEN 'conflicting_input'
            WHEN f.full_sync THEN NULL
            WHEN NOT f.saved_exists AND f.expiry = 0 THEN NULL
            WHEN f.saved_source IS NULL AND f.saved_expiry IS NULL AND f.expiry = 0
                 AND f.bucket >= v_avail AND f.single_source THEN NULL
            WHEN f.saved_expiry = f.expiry AND f.saved_source = f.input_source THEN NULL
            ELSE 'incomplete_history'
        END AS reason
          FROM facts f
    ),
    saved AS (
        INSERT INTO device_em.energy_15min
            (bucket, device, tag, domain, phase, channel,
             sum_val, sample_count, min_val, max_val, source_kind, source_expiry_id, minute_mask, minute_vals)
        SELECT d.bucket, d.device, d.tag, d.domain, d.phase, d.channel::SMALLINT,
               d.sum_val, d.sample_count, d.min_val, d.max_val, d.input_source, d.expiry, d.minute_mask,
               CASE WHEN device_em.fn_em_keeps_minute_vals(d.tag) THEN d.minute_vals END
          FROM decisions d
         WHERE d.reason IS NULL AND NOT d.add_only
         ORDER BY 1, 2, 3, 4, 5, 6
        ON CONFLICT (bucket, device, tag, domain, phase, channel) DO UPDATE
        SET sum_val = EXCLUDED.sum_val, sample_count = EXCLUDED.sample_count,
            min_val = EXCLUDED.min_val, max_val = EXCLUDED.max_val,
            source_kind = EXCLUDED.source_kind, source_expiry_id = EXCLUDED.source_expiry_id,
            minute_mask = EXCLUDED.minute_mask, minute_vals = EXCLUDED.minute_vals
        -- Raw records are only added, so a build that saw fewer of them is older and never replaces a newer one.
        WHERE device_em.energy_15min.source_kind IS DISTINCT FROM 'em_sync'
           OR (EXCLUDED.source_kind = 'em_sync'
               AND EXCLUDED.sample_count >= device_em.energy_15min.sample_count)
        RETURNING bucket, device, tag, domain, phase, channel
    ),
    added AS (
        -- Raw minutes the merged block lacks, under the same mask re-check as the history merge.
        INSERT INTO device_em.energy_15min
            (bucket, device, tag, domain, phase, channel,
             sum_val, sample_count, min_val, max_val, source_kind, source_expiry_id, minute_mask, minute_vals)
        SELECT d.bucket, d.device, d.tag, d.domain, d.phase, d.channel::SMALLINT,
               d.sum_val, d.sample_count, d.min_val, d.max_val, 'em_sync', d.expiry, d.minute_mask,
               CASE WHEN device_em.fn_em_keeps_minute_vals(d.tag) THEN d.minute_vals END
          FROM decisions d
         WHERE d.reason = 'add'
         ORDER BY 1, 2, 3, 4, 5, 6
        ON CONFLICT (bucket, device, tag, domain, phase, channel) DO UPDATE
        SET sum_val = device_em.energy_15min.sum_val + EXCLUDED.sum_val,
            sample_count = device_em.energy_15min.sample_count + EXCLUDED.sample_count,
            min_val = LEAST(device_em.energy_15min.min_val, EXCLUDED.min_val),
            max_val = GREATEST(device_em.energy_15min.max_val, EXCLUDED.max_val),
            minute_mask = device_em.energy_15min.minute_mask | EXCLUDED.minute_mask,
            minute_vals = device_em.fn_em_merge_minute_vals(device_em.energy_15min.minute_vals, EXCLUDED.minute_vals)
        WHERE device_em.energy_15min.source_kind = 'em_sync'
          AND device_em.energy_15min.minute_mask IS NOT NULL
          AND device_em.energy_15min.minute_mask & EXCLUDED.minute_mask = 0
        RETURNING bucket, device, tag, domain, phase, channel
    ),
    blocked AS (
        -- A block the rules refuse stays visible as held work, as the rollup holds it.
        INSERT INTO device_em.rollup_dirty
            (bucket, device, tag, domain, phase, channel, blocked_at, blocked_reason)
        SELECT d.bucket, d.device, d.tag, d.domain, d.phase, d.channel::SMALLINT, clock_timestamp(), d.reason
          FROM decisions d
         WHERE d.reason IS NOT NULL AND d.reason NOT IN ('add', 'skip')
         ORDER BY 1, 2, 3, 4, 5, 6
        -- A key already held or abandoned gets this new input: touching last_dirty clears both, so the rollup
        -- judges it again and records its reason (fn_rollup_input_changed).
        ON CONFLICT (bucket, device, tag, domain, phase, channel) DO UPDATE
        SET last_dirty = now(), ready_at = now()
        WHERE device_em.rollup_dirty.blocked_at IS NOT NULL
        RETURNING 1
    ),
    released AS (
        -- A held key this call built is no longer held: every block below the cursor is built or held, never both.
        DELETE FROM device_em.rollup_dirty r
         USING (SELECT * FROM saved UNION ALL SELECT * FROM added) w
         WHERE r.blocked_at IS NOT NULL
           AND r.bucket = w.bucket AND r.device = w.device AND r.tag = w.tag AND r.domain = w.domain
           AND r.phase IS NOT DISTINCT FROM w.phase
           AND r.channel IS NOT DISTINCT FROM w.channel
        RETURNING 1
    ),
    cur AS (
        UPDATE device_em.sync s
           SET closed_to = t.new_closed
          FROM todo t
         WHERE s.device = t.device
           AND s.channel = t.channel
           AND t.new_closed IS NOT NULL
           AND s.closed_to IS DISTINCT FROM t.new_closed
        RETURNING 1
    )
    SELECT (SELECT count(*) FROM saved) + (SELECT count(*) FROM added)
      INTO v_n
      FROM (SELECT count(*) FROM blocked) ensure_blocked_exec
     CROSS JOIN (SELECT count(*) FROM released) ensure_released_exec
     CROSS JOIN (SELECT count(*) FROM refused) ensure_refused_exec
     CROSS JOIN (SELECT count(*) FROM cur) ensure_cur_exec;
    RETURN v_n;
END;
$$;

--------------DOWN
SET search_path TO device_em, public;

-- Builds the blocks of each channel from raw: [closed, hi) once, plus closed blocks that got raw minutes (p_rawb).
-- The caller holds the channels' sync rows.
CREATE OR REPLACE FUNCTION device_em.fn_em_close_blocks_v7(
    p_dev    INT[],
    p_ch     INT[],
    p_closed TIMESTAMPTZ[],
    p_hi     TIMESTAMPTZ[],
    p_rawb   tstzmultirange[],
    p_fold   TIMESTAMPTZ
)
RETURNS BIGINT
LANGUAGE plpgsql
SET timescaledb.max_tuples_decompressed_per_dml_transaction TO '0'
AS $$
DECLARE
    v_avail TIMESTAMPTZ;
    v_n     BIGINT;
BEGIN
    SELECT source_available_from INTO v_avail FROM device_em.stats_retention WHERE singleton;
    WITH ch AS (
        SELECT x.device, x.channel, x.hi, x.rawb,
               -- A channel never closed starts at its first raw block.
               COALESCE(x.closed, LEAST(lower(x.rawb), x.hi)) AS lo,
               -- A channel with no cursor and no watermark (push only) gets one at its first raw block.
               COALESCE(GREATEST(x.closed, x.hi), lower(x.rawb)) AS new_closed
          FROM unnest(p_dev, p_ch, p_closed, p_hi, p_rawb) AS x(device, channel, closed, hi, rawb)
    ),
    todo AS (
        -- Open blocks are built wherever they lie: raw kept past the fold edge for them is only dropped once they close.
        SELECT c.device, c.channel, c.new_closed,
               CASE WHEN c.hi > c.lo THEN tstzmultirange(tstzrange(c.lo, c.hi)) ELSE '{}'::tstzmultirange END
               + CASE WHEN c.lo IS NOT NULL
                      THEN COALESCE(c.rawb * tstzmultirange(tstzrange(NULL, c.lo)), '{}'::tstzmultirange)
                      ELSE COALESCE(c.rawb, '{}'::tstzmultirange) END AS spans
          FROM ch c
    ),
    raw AS (
        SELECT t.device, t.channel, st.tag, st.domain, st.phase,
               time_bucket(INTERVAL '15 min', st.ts) AS bucket, st.ts, st.val, st.source, st.sample_period
          FROM todo t
         CROSS JOIN LATERAL unnest(t.spans) AS sp
         CROSS JOIN LATERAL (
             SELECT x.tag, x.domain, x.phase, x.ts, x.val, x.source, x.sample_period
               FROM device_em.stats x
              WHERE x.device = t.device
                AND x.ts >= lower(sp)
                AND x.ts < upper(sp)
                AND x.channel = t.channel
             OFFSET 0
         ) st
    ),
    keys AS (
        SELECT r.device, r.channel, r.tag, r.domain, r.phase, r.bucket,
               array_agg(r.ts) AS ts, array_agg(r.val) AS val,
               array_agg(r.source) AS src, array_agg(r.sample_period) AS per
          FROM raw r
         GROUP BY 1, 2, 3, 4, 5, 6
        -- Live-only keys stay with the rollup worker.
        HAVING bool_or(r.source = 'em_sync')
    ),
    stored AS (
        SELECT k.*, e.bucket IS NOT NULL AS saved_exists, e.source_kind AS saved_source,
               e.source_expiry_id AS saved_expiry, e.minute_mask AS saved_mask, e.minute_vals AS saved_vals,
               -- Merged history may already hold minutes of this block: raw is added to it, never put in its place.
               k.bucket < COALESCE(p_fold, '-infinity') AND e.bucket IS NOT NULL AS add_only
          FROM keys k
          LEFT JOIN LATERAL (
              SELECT e.bucket, e.source_kind, e.source_expiry_id, e.minute_mask, e.minute_vals
                FROM device_em.energy_15min e
               WHERE e.bucket = k.bucket AND e.device = k.device AND e.tag = k.tag AND e.domain = k.domain
                 AND e.phase IS NOT DISTINCT FROM k.phase
                 AND e.channel IS NOT DISTINCT FROM k.channel
               LIMIT 1
          ) e ON TRUE
    ),
    refused AS (
        -- Raw minutes a merged block cannot take are held, as the history merge holds them: a live block,
        -- or a minute the block already counts with another energy value (or as part of a longer record).
        INSERT INTO device_em.em_record_hold
            (device, channel, tag, domain, phase, ts, val, sample_period, source, reason)
        SELECT k.device, k.channel::SMALLINT, k.tag, k.domain, k.phase, r.ts, r.val, r.per, r.src,
               CASE WHEN k.saved_source IS DISTINCT FROM 'em_sync' THEN 'live_block'
                    WHEN k.saved_vals[floor(EXTRACT(EPOCH FROM r.ts - k.bucket) / 60)::INT + 1] IS NULL THEN 'overlap'
                    ELSE 'conflict' END
          FROM stored k
         CROSS JOIN LATERAL unnest(k.ts, k.val, k.src, k.per) AS r(ts, val, src, per)
         WHERE k.add_only
           AND r.src = 'em_sync'
           AND (k.saved_source IS DISTINCT FROM 'em_sync'
                OR (COALESCE(k.saved_mask, 32767) & device_em.fn_em_minute_bits(r.ts, r.per, k.bucket) <> 0
                    AND device_em.fn_em_keeps_minute_vals(k.tag)
                    AND k.saved_vals[floor(EXTRACT(EPOCH FROM r.ts - k.bucket) / 60)::INT + 1]
                        IS DISTINCT FROM r.val))
         ORDER BY 1, 2, 6, 3
        ON CONFLICT DO NOTHING
        RETURNING 1
    ),
    facts AS MATERIALIZED (
        SELECT k.device, k.channel, k.tag, k.domain, k.phase, k.bucket, k.saved_exists, k.saved_source,
               k.saved_expiry, k.saved_mask, k.add_only, b.*, x.expiry
          FROM stored k
          LEFT JOIN LATERAL (
              SELECT array_agg(r.ts ORDER BY r.i) AS ts, array_agg(r.val ORDER BY r.i) AS val,
                     array_agg(r.src ORDER BY r.i) AS src, array_agg(r.per ORDER BY r.i) AS per
                FROM unnest(k.ts, k.val, k.src, k.per) WITH ORDINALITY AS r(ts, val, src, per, i)
               WHERE k.add_only
                 AND COALESCE(k.saved_mask, 32767)
                     & device_em.fn_em_minute_bits(r.ts, r.per, k.bucket) = 0
          ) f ON k.add_only
         CROSS JOIN LATERAL device_em.fn_rollup_bucket_values(
             CASE WHEN k.add_only THEN f.ts ELSE k.ts END, CASE WHEN k.add_only THEN f.val ELSE k.val END,
             CASE WHEN k.add_only THEN f.src ELSE k.src END, CASE WHEN k.add_only THEN f.per ELSE k.per END,
             k.bucket, k.bucket + INTERVAL '15 min') b
         CROSS JOIN LATERAL (
             SELECT COALESCE(max(se.id), 0) AS expiry
               FROM device_em.stats_expiry se
              WHERE se.range_start < k.bucket + INTERVAL '15 min'
                AND se.range_end > k.bucket
         ) x
    ),
    decisions AS MATERIALIZED (
        -- The rollup's own rules, so one block rule holds on both paths.
        SELECT f.*, CASE
            -- Nothing new for a merged block is no work; a live block's minutes went to the hold above.
            WHEN f.add_only THEN CASE WHEN f.saved_source IS DISTINCT FROM 'em_sync' OR f.sample_count = 0 THEN 'skip' ELSE 'add' END
            WHEN f.sample_count = 0 THEN 'missing_input'
            WHEN f.conflict THEN 'conflicting_input'
            WHEN f.full_sync THEN NULL
            WHEN NOT f.saved_exists AND f.expiry = 0 THEN NULL
            WHEN f.saved_source IS NULL AND f.saved_expiry IS NULL AND f.expiry = 0
                 AND f.bucket >= v_avail AND f.single_source THEN NULL
            WHEN f.saved_expiry = f.expiry AND f.saved_source = f.input_source THEN NULL
            ELSE 'incomplete_history'
        END AS reason
          FROM facts f
    ),
    saved AS (
        INSERT INTO device_em.energy_15min
            (bucket, device, tag, domain, phase, channel,
             sum_val, sample_count, min_val, max_val, source_kind, source_expiry_id, minute_mask, minute_vals)
        SELECT d.bucket, d.device, d.tag, d.domain, d.phase, d.channel::SMALLINT,
               d.sum_val, d.sample_count, d.min_val, d.max_val, d.input_source, d.expiry, d.minute_mask,
               CASE WHEN device_em.fn_em_keeps_minute_vals(d.tag) THEN d.minute_vals END
          FROM decisions d
         WHERE d.reason IS NULL AND NOT d.add_only
         ORDER BY 1, 2, 3, 4, 5, 6
        ON CONFLICT (bucket, device, tag, domain, phase, channel) DO UPDATE
        SET sum_val = EXCLUDED.sum_val, sample_count = EXCLUDED.sample_count,
            min_val = EXCLUDED.min_val, max_val = EXCLUDED.max_val,
            source_kind = EXCLUDED.source_kind, source_expiry_id = EXCLUDED.source_expiry_id,
            minute_mask = EXCLUDED.minute_mask, minute_vals = EXCLUDED.minute_vals
        -- Raw records are only added, so a build that saw fewer of them is older and never replaces a newer one.
        WHERE device_em.energy_15min.source_kind IS DISTINCT FROM 'em_sync'
           OR (EXCLUDED.source_kind = 'em_sync'
               AND EXCLUDED.sample_count >= device_em.energy_15min.sample_count)
        RETURNING bucket, device, tag, domain, phase, channel
    ),
    added AS (
        -- Raw minutes the merged block lacks, under the same mask re-check as the history merge.
        INSERT INTO device_em.energy_15min
            (bucket, device, tag, domain, phase, channel,
             sum_val, sample_count, min_val, max_val, source_kind, source_expiry_id, minute_mask, minute_vals)
        SELECT d.bucket, d.device, d.tag, d.domain, d.phase, d.channel::SMALLINT,
               d.sum_val, d.sample_count, d.min_val, d.max_val, 'em_sync', d.expiry, d.minute_mask,
               CASE WHEN device_em.fn_em_keeps_minute_vals(d.tag) THEN d.minute_vals END
          FROM decisions d
         WHERE d.reason = 'add'
         ORDER BY 1, 2, 3, 4, 5, 6
        ON CONFLICT (bucket, device, tag, domain, phase, channel) DO UPDATE
        SET sum_val = device_em.energy_15min.sum_val + EXCLUDED.sum_val,
            sample_count = device_em.energy_15min.sample_count + EXCLUDED.sample_count,
            min_val = LEAST(device_em.energy_15min.min_val, EXCLUDED.min_val),
            max_val = GREATEST(device_em.energy_15min.max_val, EXCLUDED.max_val),
            minute_mask = device_em.energy_15min.minute_mask | EXCLUDED.minute_mask,
            minute_vals = device_em.fn_em_merge_minute_vals(device_em.energy_15min.minute_vals, EXCLUDED.minute_vals)
        WHERE device_em.energy_15min.source_kind = 'em_sync'
          AND device_em.energy_15min.minute_mask IS NOT NULL
          AND device_em.energy_15min.minute_mask & EXCLUDED.minute_mask = 0
        RETURNING bucket, device, tag, domain, phase, channel
    ),
    blocked AS (
        -- A block the rules refuse stays visible as held work, as the rollup holds it.
        INSERT INTO device_em.rollup_dirty
            (bucket, device, tag, domain, phase, channel, blocked_at, blocked_reason)
        SELECT d.bucket, d.device, d.tag, d.domain, d.phase, d.channel::SMALLINT, clock_timestamp(), d.reason
          FROM decisions d
         WHERE d.reason IS NOT NULL AND d.reason NOT IN ('add', 'skip')
         ORDER BY 1, 2, 3, 4, 5, 6
        -- A key already held or abandoned gets this new input: touching last_dirty clears both, so the rollup
        -- judges it again and records its reason (fn_rollup_input_changed).
        ON CONFLICT (bucket, device, tag, domain, phase, channel) DO UPDATE
        SET last_dirty = now(), ready_at = now()
        WHERE device_em.rollup_dirty.blocked_at IS NOT NULL
        RETURNING 1
    ),
    released AS (
        -- A held key this call built is no longer held: every block below the cursor is built or held, never both.
        DELETE FROM device_em.rollup_dirty r
         USING (SELECT * FROM saved UNION ALL SELECT * FROM added) w
         WHERE r.blocked_at IS NOT NULL
           AND r.bucket = w.bucket AND r.device = w.device AND r.tag = w.tag AND r.domain = w.domain
           AND r.phase IS NOT DISTINCT FROM w.phase
           AND r.channel IS NOT DISTINCT FROM w.channel
        RETURNING 1
    ),
    cur AS (
        UPDATE device_em.sync s
           SET closed_to = t.new_closed
          FROM todo t
         WHERE s.device = t.device
           AND s.channel = t.channel
           AND t.new_closed IS NOT NULL
           AND s.closed_to IS DISTINCT FROM t.new_closed
        RETURNING 1
    )
    SELECT (SELECT count(*) FROM saved) + (SELECT count(*) FROM added)
      INTO v_n
      FROM (SELECT count(*) FROM blocked) ensure_blocked_exec
     CROSS JOIN (SELECT count(*) FROM released) ensure_released_exec
     CROSS JOIN (SELECT count(*) FROM refused) ensure_refused_exec
     CROSS JOIN (SELECT count(*) FROM cur) ensure_cur_exec;
    RETURN v_n;
END;
$$;
