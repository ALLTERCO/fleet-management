--------------UP
-- Expiry metadata depends only on the bucket and the staged write's expiry ceiling.
SET search_path TO device_em, public;

CREATE OR REPLACE FUNCTION device_em.fn_em_history_stage_build(
    p_device  INT[],
    p_channel INT[],
    p_before  TIMESTAMPTZ[]
)
RETURNS INT
LANGUAGE plpgsql
-- A block can sit in a compressed energy_15min chunk.
SET timescaledb.max_tuples_decompressed_per_dml_transaction TO '0'
SET work_mem TO '32MB'
AS $$
DECLARE
    v_ids     BIGINT[];
    v_parts   device_em.em_stage_part[];
    v_rounds  INT;
    v_refused INT[] := '{}';
    v_lo      TIMESTAMPTZ;
    v_hi      TIMESTAMPTZ;
    v_devs    INT[];
    v_found   INT[] := '{}';
    v_new     BOOLEAN[];
    v_rows    device_em.em_stage_part[];
    v_folded  INT[] := '{}';
    v_skip    BOOLEAN[] := '{}';
BEGIN
    SELECT array_agg(l.id ORDER BY l.id)
      INTO v_ids
      FROM (
          SELECT s.id
            FROM device_em.em_history_stage s
            JOIN unnest(p_device, p_channel, p_before) AS w(device, channel, before)
              ON s.device = w.device
             AND s.channel = w.channel
             AND upper(s.span) <= w.before
           ORDER BY s.id
             FOR UPDATE OF s
      ) l;
    IF v_ids IS NULL THEN
        RETURN 0;
    END IF;

    WITH g AS MATERIALIZED (
        -- Each staged write's blocks from its own arrays, one small group per write: no sort over the whole set.
        SELECT s.id, s.device, s.channel::SMALLINT AS channel, s.source, s.expiry_id, b.*
          FROM device_em.em_history_stage s
         CROSS JOIN LATERAL (
             WITH raw AS MATERIALIZED (
                 SELECT u.*, u.ts - (u.ts % 900 + 900) % 900 AS b0, (u.ts % 900 + 900) % 900 / 60 AS slot
                   FROM unnest(s.tag, s.domain, s.phase, s.ts, s.val, s.period) AS u(tag, domain, phase, ts, val, period)
             ),
             totals AS MATERIALIZED (
                 SELECT x.b0, x.tag, x.domain, x.phase,
                        sum(x.val::DOUBLE PRECISION) AS sum_val, count(*) AS sample_count,
                        min(x.val::DOUBLE PRECISION) AS min_val, max(x.val::DOUBLE PRECISION) AS max_val,
                        bit_or(1 << x.slot::INT) AS bits,
                        -- Whole unique minutes with this magnitude bound add exactly in any order.
                        bool_and(COALESCE(x.period = 60 AND x.ts % 60 = 0
                                          AND x.val NOT IN ('NaN'::real, 'Infinity'::real, '-Infinity'::real)
                                          AND float4send(x.val) <> '\x80000000'::BYTEA, FALSE))
                        AND bit_count(bit_or(1 << x.slot::INT)::BIT(15)) = count(*)
                        AND COALESCE(max(abs(x.val::DOUBLE PRECISION))
                                     < 33554432 * min(abs(x.val::DOUBLE PRECISION)) FILTER (WHERE x.val <> 0), TRUE) AS exact
                   FROM raw x
                  GROUP BY x.b0, x.tag, x.domain, x.phase
             ),
             kept_minutes AS (
                 -- Other tags and fallback blocks discard these arrays, so they never enter the aggregates.
                 SELECT x.b0, x.tag, x.domain, x.phase,
                        ARRAY[
                            min(x.val) FILTER (WHERE x.slot = 0),  min(x.val) FILTER (WHERE x.slot = 1),
                            min(x.val) FILTER (WHERE x.slot = 2),  min(x.val) FILTER (WHERE x.slot = 3),
                            min(x.val) FILTER (WHERE x.slot = 4),  min(x.val) FILTER (WHERE x.slot = 5),
                            min(x.val) FILTER (WHERE x.slot = 6),  min(x.val) FILTER (WHERE x.slot = 7),
                            min(x.val) FILTER (WHERE x.slot = 8),  min(x.val) FILTER (WHERE x.slot = 9),
                            min(x.val) FILTER (WHERE x.slot = 10), min(x.val) FILTER (WHERE x.slot = 11),
                            min(x.val) FILTER (WHERE x.slot = 12), min(x.val) FILTER (WHERE x.slot = 13),
                            min(x.val) FILTER (WHERE x.slot = 14)
                        ]::REAL[] AS minute_vals
                   FROM raw x
                   JOIN totals k
                     ON k.b0 = x.b0 AND k.tag = x.tag
                    AND k.domain IS NOT DISTINCT FROM x.domain
                    AND k.phase IS NOT DISTINCT FROM x.phase
                    AND k.exact
                  WHERE s.source = 'em_sync' AND device_em.fn_em_keeps_minute_vals(k.tag)
                  GROUP BY x.b0, x.tag, x.domain, x.phase
             )
             SELECT to_timestamp(a.b0) AS bucket, a.tag, a.domain, a.phase,
                    a.sum_val, a.sample_count, a.min_val, a.max_val, a.bits, m.minute_vals, a.exact
               FROM totals a
               LEFT JOIN kept_minutes m
                 ON m.b0 = a.b0 AND m.tag = a.tag
                AND m.domain IS NOT DISTINCT FROM a.domain
                AND m.phase IS NOT DISTINCT FROM a.phase
         ) b
         WHERE s.id = ANY(v_ids)
    ),
    expiry AS MATERIALIZED (
        SELECT k.bucket, k.expiry_id,
               COALESCE((
                   SELECT max(x.id)
                     FROM device_em.stats_expiry x
                    WHERE x.range_start < k.bucket + INTERVAL '15 min'
                      AND x.range_end > k.bucket
                      AND x.id <= k.expiry_id
               ), 0) AS source_expiry_id
          FROM (SELECT DISTINCT g.bucket, g.expiry_id FROM g) k
    ),
    v AS (
        SELECT g.id, g.bucket, g.device, g.tag, g.domain, g.phase, g.channel, g.expiry_id,
               g.sum_val, g.sample_count, g.min_val, g.max_val,
               CASE WHEN g.source = 'em_sync' THEN 'em_sync' ELSE 'live' END AS source_kind,
               CASE WHEN g.source = 'em_sync' THEN g.bits END AS minute_mask,
               CASE WHEN g.source = 'em_sync' THEN g.minute_vals END AS minute_vals
          FROM g
         WHERE g.exact
        UNION ALL
        -- Any other block keeps the per-block function, its inputs in time order as the writer grouped them.
        SELECT k.id, k.bucket, k.device, k.tag, k.domain, k.phase, k.channel, k.expiry_id,
               b.sum_val, b.sample_count, b.min_val, b.max_val, b.input_source, b.minute_mask, b.minute_vals
          FROM (
              SELECT g.id, g.bucket, g.device, g.tag, g.domain, g.phase, g.channel, g.expiry_id,
                     array_agg(to_timestamp(u.ts) ORDER BY u.ts) AS ts, array_agg(u.val ORDER BY u.ts) AS val,
                     array_agg(g.source) AS source, array_agg(u.period ORDER BY u.ts) AS period
                FROM g
                JOIN device_em.em_history_stage s
                  ON s.id = g.id
               CROSS JOIN LATERAL unnest(s.tag, s.domain, s.phase, s.ts, s.val, s.period)
                     AS u(tag, domain, phase, ts, val, period)
               WHERE NOT g.exact
                 AND time_bucket(INTERVAL '15 min', to_timestamp(u.ts)) = g.bucket
                 AND u.tag = g.tag AND u.domain = g.domain AND u.phase IS NOT DISTINCT FROM g.phase
               GROUP BY 1, 2, 3, 4, 5, 6, 7, 8
          ) k
         CROSS JOIN LATERAL device_em.fn_rollup_bucket_values(
             k.ts, k.val, k.source, k.period, k.bucket, k.bucket + INTERVAL '15 min') b
    ),
    p AS (
        SELECT row_number() OVER (ORDER BY v.id, v.bucket, v.device, v.tag, v.domain, v.phase, v.channel)::INT AS part,
               v.id AS stage_id,
               row_number() OVER (PARTITION BY v.bucket, v.device, v.tag, v.domain, v.phase, v.channel
                                  ORDER BY v.id)::INT AS round,
               v.bucket, v.device, v.tag, v.domain, v.phase, v.channel,
               v.sum_val, v.sample_count, v.min_val, v.max_val, v.source_kind,
               COALESCE(e.source_expiry_id, 0) AS source_expiry_id,
               v.minute_mask,
               CASE WHEN device_em.fn_em_keeps_minute_vals(v.tag) THEN v.minute_vals END AS minute_vals
          FROM v
          LEFT JOIN expiry e ON e.bucket = v.bucket AND e.expiry_id = v.expiry_id
    )
    SELECT array_agg(ROW(p.*)::device_em.em_stage_part), COALESCE(max(p.round), 0)
      INTO v_parts, v_rounds
      FROM p;

    -- Round one's blocks a stored row holds, read one UTC day at a time by constant bounds: a compressed day is read
    -- by segment, never probed per block, and writes of different ages never read the days between them.
    FOR v_lo, v_hi, v_devs IN
        SELECT min(bl.bucket), max(bl.bucket), array_agg(DISTINCT bl.device)
          FROM unnest(v_parts) bl
         WHERE bl.round = 1
         GROUP BY time_bucket(INTERVAL '1 day', bl.bucket)
    LOOP
        WITH e AS MATERIALIZED (
            SELECT e.bucket, e.device, e.tag, e.domain, e.phase, e.channel
              FROM device_em.energy_15min e
             WHERE e.bucket BETWEEN v_lo AND v_hi
               AND e.device = ANY(v_devs)
        )
        -- The block key is unique, so a part meets one row at most.
        SELECT v_found || COALESCE(array_agg(bl.part), '{}')
          INTO v_found
          FROM unnest(v_parts) bl
          JOIN e
            ON e.bucket = bl.bucket AND e.device = bl.device AND e.tag = bl.tag AND e.domain = bl.domain
           AND e.phase IS NOT DISTINCT FROM bl.phase
           AND e.channel IS NOT DISTINCT FROM bl.channel
         WHERE bl.round = 1;
    END LOOP;
    -- The others take a plain insert, about half the cost of an upsert. By part number, so a row reads its flag
    -- by position.
    SELECT array_agg(bl.round = 1 AND f.part IS NULL ORDER BY bl.part)
      INTO v_new
      FROM unnest(v_parts) bl
      LEFT JOIN unnest(v_found) AS f(part)
        ON f.part = bl.part;
    IF true = ANY(v_new) THEN
        -- A new block's later writes merge into it here, round by round, by the rule of the round upsert below.
        v_rows := ARRAY(SELECT ROW(bl.*)::device_em.em_stage_part FROM unnest(v_parts) bl WHERE v_new[bl.part]);
        FOR v_round IN 2 .. v_rounds LOOP
            SELECT array_agg(
                       CASE WHEN n.part IS NULL OR NOT c.ok THEN ROW(a.*)::device_em.em_stage_part
                       ELSE ROW(a.part, a.stage_id, a.round, a.bucket, a.device, a.tag, a.domain, a.phase, a.channel,
                                CASE WHEN a.source_kind = 'em_sync' THEN a.sum_val + n.sum_val ELSE n.sum_val END,
                                CASE WHEN a.source_kind = 'em_sync'
                                     THEN a.sample_count + n.sample_count ELSE n.sample_count END,
                                CASE WHEN a.source_kind = 'em_sync' THEN LEAST(a.min_val, n.min_val) ELSE n.min_val END,
                                CASE WHEN a.source_kind = 'em_sync'
                                     THEN GREATEST(a.max_val, n.max_val) ELSE n.max_val END,
                                n.source_kind,
                                CASE WHEN a.source_kind = 'em_sync'
                                     THEN a.source_expiry_id ELSE n.source_expiry_id END,
                                CASE WHEN a.source_kind = 'em_sync'
                                     THEN a.minute_mask | n.minute_mask ELSE n.minute_mask END,
                                CASE WHEN a.source_kind = 'em_sync'
                                     THEN device_em.fn_em_merge_minute_vals(a.minute_vals, n.minute_vals)
                                     ELSE n.minute_vals END)::device_em.em_stage_part
                       END),
                   v_folded || COALESCE(array_agg(n.part) FILTER (WHERE n.part IS NOT NULL), '{}'),
                   v_refused || COALESCE(array_agg(n.part) FILTER (WHERE n.part IS NOT NULL AND NOT c.ok), '{}')
              INTO v_rows, v_folded, v_refused
              FROM unnest(v_rows) a
              LEFT JOIN unnest(v_parts) n
                ON n.round = v_round
               AND n.bucket = a.bucket AND n.device = a.device AND n.tag = a.tag AND n.domain = a.domain
               AND n.phase IS NOT DISTINCT FROM a.phase
               AND n.channel IS NOT DISTINCT FROM a.channel
             -- The upsert's WHERE, where NULL refuses as false does.
             CROSS JOIN LATERAL (
                 SELECT COALESCE((a.source_kind = 'em_sync' AND a.minute_mask IS NOT NULL
                                  AND a.minute_mask & n.minute_mask = 0)
                                 OR (a.source_kind IS DISTINCT FROM 'em_sync' AND n.minute_mask = 32767), FALSE) AS ok
             ) c;
        END LOOP;
        -- The parts the insert below takes, merged or refused: by part number, like v_new.
        SELECT array_agg(v_new[bl.part] OR f.part IS NOT NULL ORDER BY bl.part)
          INTO v_skip
          FROM unnest(v_parts) bl
          LEFT JOIN unnest(v_folded) AS f(part)
            ON f.part = bl.part;
        BEGIN
            INSERT INTO device_em.energy_15min
                (bucket, device, tag, domain, phase, channel,
                 sum_val, sample_count, min_val, max_val, source_kind, source_expiry_id,
                 minute_mask, minute_vals)
            SELECT bl.bucket, bl.device, bl.tag, bl.domain, bl.phase, bl.channel,
                   bl.sum_val, bl.sample_count, bl.min_val, bl.max_val, bl.source_kind, bl.source_expiry_id,
                   bl.minute_mask, bl.minute_vals
              FROM unnest(v_rows) bl
             ORDER BY 1, 2, 3, 4, 5, 6;
        EXCEPTION WHEN unique_violation THEN
            -- Another writer stored one of these blocks since the read: the round upserts take every write again.
            v_skip := '{}';
            v_refused := '{}';
        END;
    END IF;

    -- Round n applies each block's n-th write, as the n-th write would have merged it.
    FOR v_round IN 1 .. v_rounds LOOP
        -- A round of new blocks only is done: an empty upsert would still fire the statement triggers.
        CONTINUE WHEN NOT EXISTS (
            SELECT 1 FROM unnest(v_parts) bl WHERE bl.round = v_round AND NOT COALESCE(v_skip[bl.part], FALSE));
        WITH merged AS (
            INSERT INTO device_em.energy_15min
                (bucket, device, tag, domain, phase, channel,
                 sum_val, sample_count, min_val, max_val, source_kind, source_expiry_id,
                 minute_mask, minute_vals)
            SELECT bl.bucket, bl.device, bl.tag, bl.domain, bl.phase, bl.channel,
                   bl.sum_val, bl.sample_count, bl.min_val, bl.max_val, bl.source_kind, bl.source_expiry_id,
                   bl.minute_mask, bl.minute_vals
              FROM unnest(v_parts) bl
             WHERE bl.round = v_round AND NOT COALESCE(v_skip[bl.part], FALSE)
             ORDER BY 1, 2, 3, 4, 5, 6
            ON CONFLICT (bucket, device, tag, domain, phase, channel) DO UPDATE
            SET sum_val = CASE WHEN device_em.energy_15min.source_kind = 'em_sync'
                               THEN device_em.energy_15min.sum_val + EXCLUDED.sum_val
                               ELSE EXCLUDED.sum_val END,
                sample_count = CASE WHEN device_em.energy_15min.source_kind = 'em_sync'
                                    THEN device_em.energy_15min.sample_count + EXCLUDED.sample_count
                                    ELSE EXCLUDED.sample_count END,
                min_val = CASE WHEN device_em.energy_15min.source_kind = 'em_sync'
                               THEN LEAST(device_em.energy_15min.min_val, EXCLUDED.min_val)
                               ELSE EXCLUDED.min_val END,
                max_val = CASE WHEN device_em.energy_15min.source_kind = 'em_sync'
                               THEN GREATEST(device_em.energy_15min.max_val, EXCLUDED.max_val)
                               ELSE EXCLUDED.max_val END,
                minute_mask = CASE WHEN device_em.energy_15min.source_kind = 'em_sync'
                                   THEN device_em.energy_15min.minute_mask | EXCLUDED.minute_mask
                                   ELSE EXCLUDED.minute_mask END,
                minute_vals = CASE WHEN device_em.energy_15min.source_kind = 'em_sync'
                                   THEN device_em.fn_em_merge_minute_vals(
                                            device_em.energy_15min.minute_vals, EXCLUDED.minute_vals)
                                   ELSE EXCLUDED.minute_vals END,
                source_expiry_id = CASE WHEN device_em.energy_15min.source_kind = 'em_sync'
                                        THEN device_em.energy_15min.source_expiry_id
                                        ELSE EXCLUDED.source_expiry_id END,
                source_kind = EXCLUDED.source_kind
            -- Re-checked on the locked row: a minute is added only while its bit is clear.
            WHERE (device_em.energy_15min.source_kind = 'em_sync'
                   AND device_em.energy_15min.minute_mask IS NOT NULL
                   AND device_em.energy_15min.minute_mask & EXCLUDED.minute_mask = 0)
               OR (device_em.energy_15min.source_kind IS DISTINCT FROM 'em_sync'
                   AND EXCLUDED.minute_mask = 32767)
            RETURNING bucket, device, tag, domain, phase, channel
        ),
        -- One set difference, usually empty: an anti-join here ran rows x rows on the planner's 1-row guess.
        missing AS MATERIALIZED (
            SELECT bl.bucket, bl.device, bl.tag, bl.domain, bl.phase, bl.channel
              FROM unnest(v_parts) bl
             WHERE bl.round = v_round AND NOT COALESCE(v_skip[bl.part], FALSE)
            EXCEPT
            SELECT m.bucket, m.device, m.tag, m.domain, m.phase, m.channel
              FROM merged m
        )
        SELECT v_refused || COALESCE(array_agg(bl.part), '{}')
          INTO v_refused
          FROM unnest(v_parts) bl
         WHERE bl.round = v_round AND NOT COALESCE(v_skip[bl.part], FALSE)
           AND EXISTS (
               SELECT 1 FROM missing m
                WHERE m.bucket = bl.bucket AND m.device = bl.device AND m.tag = bl.tag
                  AND m.domain = bl.domain AND m.phase IS NOT DISTINCT FROM bl.phase
                  AND m.channel IS NOT DISTINCT FROM bl.channel);
    END LOOP;

    IF cardinality(v_refused) > 0 THEN
        -- Another writer changed the block after the write staged it: its readings are held, as the write would hold them.
        INSERT INTO device_em.em_record_hold
            (device, channel, tag, domain, phase, ts, val, sample_period, source, pull_from, reason)
        SELECT s.device, s.channel, u.tag, u.domain, u.phase, to_timestamp(u.ts), u.val, u.period, s.source,
               s.pull_from, 'overlap'
          FROM device_em.em_history_stage s
         CROSS JOIN LATERAL unnest(s.tag, s.domain, s.phase, s.ts, s.val, s.period)
               AS u(tag, domain, phase, ts, val, period)
          JOIN unnest(v_parts) bl
            ON bl.part = ANY(v_refused)
           AND bl.stage_id = s.id
           AND bl.bucket = time_bucket(INTERVAL '15 min', to_timestamp(u.ts))
           AND bl.tag = u.tag AND bl.domain = u.domain AND bl.phase IS NOT DISTINCT FROM u.phase
         WHERE s.id = ANY(v_ids)
         ORDER BY 1, 2, 6, 3
        ON CONFLICT DO NOTHING;

        -- The write counted these minutes as recorded; held, they are not, so completeness reports them missing.
        UPDATE device_em.sync y
           SET recorded = y.recorded - l.span
          FROM (
              SELECT x.device, x.channel, range_agg(x.span) AS span
                FROM (
                    SELECT s.device, s.channel, device_em.fn_em_record_span(to_timestamp(u.ts), u.period) AS span,
                           CASE WHEN bool_or(u.tag = 'total_act_energy')
                                THEN bool_or(u.tag = 'total_act_energy' AND bl.part IS NULL)
                                ELSE bool_and(bl.part IS NULL) END AS kept
                      FROM device_em.em_history_stage s
                     CROSS JOIN LATERAL unnest(s.tag, s.domain, s.phase, s.ts, s.val, s.period)
                           AS u(tag, domain, phase, ts, val, period)
                      LEFT JOIN unnest(v_parts) bl
                        ON bl.part = ANY(v_refused)
                       AND bl.stage_id = s.id
                       AND bl.bucket = time_bucket(INTERVAL '15 min', to_timestamp(u.ts))
                       AND bl.tag = u.tag AND bl.domain = u.domain AND bl.phase IS NOT DISTINCT FROM u.phase
                     WHERE s.id = ANY(v_ids)
                     GROUP BY s.device, s.channel, u.ts, 3
                ) x
               WHERE NOT x.kept
               GROUP BY 1, 2
          ) l
         WHERE y.device = l.device
           AND y.channel = l.channel;
    END IF;

    -- Inside the app's writers the revision trigger is off, and a batch of new minutes can build an old day.
    PERFORM pg_notify('fm_energy_revision', l.organization_id)
       FROM device.list l
      WHERE l.id IN (SELECT bl.device FROM unnest(v_parts) bl)
        AND l.organization_id IS NOT NULL;

    DELETE FROM device_em.em_history_stage WHERE id = ANY(v_ids);
    RETURN cardinality(v_parts);
END;
$$;

--------------DOWN
-- Minute arrays are retained only for exact synced energy-counter blocks.
SET search_path TO device_em, public;

CREATE OR REPLACE FUNCTION device_em.fn_em_history_stage_build(
    p_device  INT[],
    p_channel INT[],
    p_before  TIMESTAMPTZ[]
)
RETURNS INT
LANGUAGE plpgsql
-- A block can sit in a compressed energy_15min chunk.
SET timescaledb.max_tuples_decompressed_per_dml_transaction TO '0'
SET work_mem TO '32MB'
AS $$
DECLARE
    v_ids     BIGINT[];
    v_parts   device_em.em_stage_part[];
    v_rounds  INT;
    v_refused INT[] := '{}';
    v_lo      TIMESTAMPTZ;
    v_hi      TIMESTAMPTZ;
    v_devs    INT[];
    v_found   INT[] := '{}';
    v_new     BOOLEAN[];
    v_rows    device_em.em_stage_part[];
    v_folded  INT[] := '{}';
    v_skip    BOOLEAN[] := '{}';
BEGIN
    SELECT array_agg(l.id ORDER BY l.id)
      INTO v_ids
      FROM (
          SELECT s.id
            FROM device_em.em_history_stage s
            JOIN unnest(p_device, p_channel, p_before) AS w(device, channel, before)
              ON s.device = w.device
             AND s.channel = w.channel
             AND upper(s.span) <= w.before
           ORDER BY s.id
             FOR UPDATE OF s
      ) l;
    IF v_ids IS NULL THEN
        RETURN 0;
    END IF;

    WITH g AS MATERIALIZED (
        -- Each staged write's blocks from its own arrays, one small group per write: no sort over the whole set.
        SELECT s.id, s.device, s.channel::SMALLINT AS channel, s.source, s.expiry_id, b.*
          FROM device_em.em_history_stage s
         CROSS JOIN LATERAL (
             WITH raw AS MATERIALIZED (
                 SELECT u.*, u.ts - (u.ts % 900 + 900) % 900 AS b0, (u.ts % 900 + 900) % 900 / 60 AS slot
                   FROM unnest(s.tag, s.domain, s.phase, s.ts, s.val, s.period) AS u(tag, domain, phase, ts, val, period)
             ),
             totals AS MATERIALIZED (
                 SELECT x.b0, x.tag, x.domain, x.phase,
                        sum(x.val::DOUBLE PRECISION) AS sum_val, count(*) AS sample_count,
                        min(x.val::DOUBLE PRECISION) AS min_val, max(x.val::DOUBLE PRECISION) AS max_val,
                        bit_or(1 << x.slot::INT) AS bits,
                        -- Whole unique minutes with this magnitude bound add exactly in any order.
                        bool_and(COALESCE(x.period = 60 AND x.ts % 60 = 0
                                          AND x.val NOT IN ('NaN'::real, 'Infinity'::real, '-Infinity'::real)
                                          AND float4send(x.val) <> '\x80000000'::BYTEA, FALSE))
                        AND bit_count(bit_or(1 << x.slot::INT)::BIT(15)) = count(*)
                        AND COALESCE(max(abs(x.val::DOUBLE PRECISION))
                                     < 33554432 * min(abs(x.val::DOUBLE PRECISION)) FILTER (WHERE x.val <> 0), TRUE) AS exact
                   FROM raw x
                  GROUP BY x.b0, x.tag, x.domain, x.phase
             ),
             kept_minutes AS (
                 -- Other tags and fallback blocks discard these arrays, so they never enter the aggregates.
                 SELECT x.b0, x.tag, x.domain, x.phase,
                        ARRAY[
                            min(x.val) FILTER (WHERE x.slot = 0),  min(x.val) FILTER (WHERE x.slot = 1),
                            min(x.val) FILTER (WHERE x.slot = 2),  min(x.val) FILTER (WHERE x.slot = 3),
                            min(x.val) FILTER (WHERE x.slot = 4),  min(x.val) FILTER (WHERE x.slot = 5),
                            min(x.val) FILTER (WHERE x.slot = 6),  min(x.val) FILTER (WHERE x.slot = 7),
                            min(x.val) FILTER (WHERE x.slot = 8),  min(x.val) FILTER (WHERE x.slot = 9),
                            min(x.val) FILTER (WHERE x.slot = 10), min(x.val) FILTER (WHERE x.slot = 11),
                            min(x.val) FILTER (WHERE x.slot = 12), min(x.val) FILTER (WHERE x.slot = 13),
                            min(x.val) FILTER (WHERE x.slot = 14)
                        ]::REAL[] AS minute_vals
                   FROM raw x
                   JOIN totals k
                     ON k.b0 = x.b0 AND k.tag = x.tag
                    AND k.domain IS NOT DISTINCT FROM x.domain
                    AND k.phase IS NOT DISTINCT FROM x.phase
                    AND k.exact
                  WHERE s.source = 'em_sync' AND device_em.fn_em_keeps_minute_vals(k.tag)
                  GROUP BY x.b0, x.tag, x.domain, x.phase
             )
             SELECT to_timestamp(a.b0) AS bucket, a.tag, a.domain, a.phase,
                    a.sum_val, a.sample_count, a.min_val, a.max_val, a.bits, m.minute_vals, a.exact
               FROM totals a
               LEFT JOIN kept_minutes m
                 ON m.b0 = a.b0 AND m.tag = a.tag
                AND m.domain IS NOT DISTINCT FROM a.domain
                AND m.phase IS NOT DISTINCT FROM a.phase
         ) b
         WHERE s.id = ANY(v_ids)
    ),
    v AS (
        SELECT g.id, g.bucket, g.device, g.tag, g.domain, g.phase, g.channel, g.expiry_id,
               g.sum_val, g.sample_count, g.min_val, g.max_val,
               CASE WHEN g.source = 'em_sync' THEN 'em_sync' ELSE 'live' END AS source_kind,
               CASE WHEN g.source = 'em_sync' THEN g.bits END AS minute_mask,
               CASE WHEN g.source = 'em_sync' THEN g.minute_vals END AS minute_vals
          FROM g
         WHERE g.exact
        UNION ALL
        -- Any other block keeps the per-block function, its inputs in time order as the writer grouped them.
        SELECT k.id, k.bucket, k.device, k.tag, k.domain, k.phase, k.channel, k.expiry_id,
               b.sum_val, b.sample_count, b.min_val, b.max_val, b.input_source, b.minute_mask, b.minute_vals
          FROM (
              SELECT g.id, g.bucket, g.device, g.tag, g.domain, g.phase, g.channel, g.expiry_id,
                     array_agg(to_timestamp(u.ts) ORDER BY u.ts) AS ts, array_agg(u.val ORDER BY u.ts) AS val,
                     array_agg(g.source) AS source, array_agg(u.period ORDER BY u.ts) AS period
                FROM g
                JOIN device_em.em_history_stage s
                  ON s.id = g.id
               CROSS JOIN LATERAL unnest(s.tag, s.domain, s.phase, s.ts, s.val, s.period)
                     AS u(tag, domain, phase, ts, val, period)
               WHERE NOT g.exact
                 AND time_bucket(INTERVAL '15 min', to_timestamp(u.ts)) = g.bucket
                 AND u.tag = g.tag AND u.domain = g.domain AND u.phase IS NOT DISTINCT FROM g.phase
               GROUP BY 1, 2, 3, 4, 5, 6, 7, 8
          ) k
         CROSS JOIN LATERAL device_em.fn_rollup_bucket_values(
             k.ts, k.val, k.source, k.period, k.bucket, k.bucket + INTERVAL '15 min') b
    ),
    p AS (
        SELECT row_number() OVER (ORDER BY v.id, v.bucket, v.device, v.tag, v.domain, v.phase, v.channel)::INT AS part,
               v.id AS stage_id,
               row_number() OVER (PARTITION BY v.bucket, v.device, v.tag, v.domain, v.phase, v.channel
                                  ORDER BY v.id)::INT AS round,
               v.bucket, v.device, v.tag, v.domain, v.phase, v.channel,
               v.sum_val, v.sample_count, v.min_val, v.max_val, v.source_kind,
               COALESCE((
                   SELECT max(x.id)
                     FROM device_em.stats_expiry x
                    WHERE x.range_start < v.bucket + INTERVAL '15 min'
                      AND x.range_end > v.bucket
                      AND x.id <= v.expiry_id
               ), 0) AS source_expiry_id,
               v.minute_mask,
               CASE WHEN device_em.fn_em_keeps_minute_vals(v.tag) THEN v.minute_vals END AS minute_vals
          FROM v
    )
    SELECT array_agg(ROW(p.*)::device_em.em_stage_part), COALESCE(max(p.round), 0)
      INTO v_parts, v_rounds
      FROM p;

    -- Round one's blocks a stored row holds, read one UTC day at a time by constant bounds: a compressed day is read
    -- by segment, never probed per block, and writes of different ages never read the days between them.
    FOR v_lo, v_hi, v_devs IN
        SELECT min(bl.bucket), max(bl.bucket), array_agg(DISTINCT bl.device)
          FROM unnest(v_parts) bl
         WHERE bl.round = 1
         GROUP BY time_bucket(INTERVAL '1 day', bl.bucket)
    LOOP
        WITH e AS MATERIALIZED (
            SELECT e.bucket, e.device, e.tag, e.domain, e.phase, e.channel
              FROM device_em.energy_15min e
             WHERE e.bucket BETWEEN v_lo AND v_hi
               AND e.device = ANY(v_devs)
        )
        -- The block key is unique, so a part meets one row at most.
        SELECT v_found || COALESCE(array_agg(bl.part), '{}')
          INTO v_found
          FROM unnest(v_parts) bl
          JOIN e
            ON e.bucket = bl.bucket AND e.device = bl.device AND e.tag = bl.tag AND e.domain = bl.domain
           AND e.phase IS NOT DISTINCT FROM bl.phase
           AND e.channel IS NOT DISTINCT FROM bl.channel
         WHERE bl.round = 1;
    END LOOP;
    -- The others take a plain insert, about half the cost of an upsert. By part number, so a row reads its flag
    -- by position.
    SELECT array_agg(bl.round = 1 AND f.part IS NULL ORDER BY bl.part)
      INTO v_new
      FROM unnest(v_parts) bl
      LEFT JOIN unnest(v_found) AS f(part)
        ON f.part = bl.part;
    IF true = ANY(v_new) THEN
        -- A new block's later writes merge into it here, round by round, by the rule of the round upsert below.
        v_rows := ARRAY(SELECT ROW(bl.*)::device_em.em_stage_part FROM unnest(v_parts) bl WHERE v_new[bl.part]);
        FOR v_round IN 2 .. v_rounds LOOP
            SELECT array_agg(
                       CASE WHEN n.part IS NULL OR NOT c.ok THEN ROW(a.*)::device_em.em_stage_part
                       ELSE ROW(a.part, a.stage_id, a.round, a.bucket, a.device, a.tag, a.domain, a.phase, a.channel,
                                CASE WHEN a.source_kind = 'em_sync' THEN a.sum_val + n.sum_val ELSE n.sum_val END,
                                CASE WHEN a.source_kind = 'em_sync'
                                     THEN a.sample_count + n.sample_count ELSE n.sample_count END,
                                CASE WHEN a.source_kind = 'em_sync' THEN LEAST(a.min_val, n.min_val) ELSE n.min_val END,
                                CASE WHEN a.source_kind = 'em_sync'
                                     THEN GREATEST(a.max_val, n.max_val) ELSE n.max_val END,
                                n.source_kind,
                                CASE WHEN a.source_kind = 'em_sync'
                                     THEN a.source_expiry_id ELSE n.source_expiry_id END,
                                CASE WHEN a.source_kind = 'em_sync'
                                     THEN a.minute_mask | n.minute_mask ELSE n.minute_mask END,
                                CASE WHEN a.source_kind = 'em_sync'
                                     THEN device_em.fn_em_merge_minute_vals(a.minute_vals, n.minute_vals)
                                     ELSE n.minute_vals END)::device_em.em_stage_part
                       END),
                   v_folded || COALESCE(array_agg(n.part) FILTER (WHERE n.part IS NOT NULL), '{}'),
                   v_refused || COALESCE(array_agg(n.part) FILTER (WHERE n.part IS NOT NULL AND NOT c.ok), '{}')
              INTO v_rows, v_folded, v_refused
              FROM unnest(v_rows) a
              LEFT JOIN unnest(v_parts) n
                ON n.round = v_round
               AND n.bucket = a.bucket AND n.device = a.device AND n.tag = a.tag AND n.domain = a.domain
               AND n.phase IS NOT DISTINCT FROM a.phase
               AND n.channel IS NOT DISTINCT FROM a.channel
             -- The upsert's WHERE, where NULL refuses as false does.
             CROSS JOIN LATERAL (
                 SELECT COALESCE((a.source_kind = 'em_sync' AND a.minute_mask IS NOT NULL
                                  AND a.minute_mask & n.minute_mask = 0)
                                 OR (a.source_kind IS DISTINCT FROM 'em_sync' AND n.minute_mask = 32767), FALSE) AS ok
             ) c;
        END LOOP;
        -- The parts the insert below takes, merged or refused: by part number, like v_new.
        SELECT array_agg(v_new[bl.part] OR f.part IS NOT NULL ORDER BY bl.part)
          INTO v_skip
          FROM unnest(v_parts) bl
          LEFT JOIN unnest(v_folded) AS f(part)
            ON f.part = bl.part;
        BEGIN
            INSERT INTO device_em.energy_15min
                (bucket, device, tag, domain, phase, channel,
                 sum_val, sample_count, min_val, max_val, source_kind, source_expiry_id,
                 minute_mask, minute_vals)
            SELECT bl.bucket, bl.device, bl.tag, bl.domain, bl.phase, bl.channel,
                   bl.sum_val, bl.sample_count, bl.min_val, bl.max_val, bl.source_kind, bl.source_expiry_id,
                   bl.minute_mask, bl.minute_vals
              FROM unnest(v_rows) bl
             ORDER BY 1, 2, 3, 4, 5, 6;
        EXCEPTION WHEN unique_violation THEN
            -- Another writer stored one of these blocks since the read: the round upserts take every write again.
            v_skip := '{}';
            v_refused := '{}';
        END;
    END IF;

    -- Round n applies each block's n-th write, as the n-th write would have merged it.
    FOR v_round IN 1 .. v_rounds LOOP
        -- A round of new blocks only is done: an empty upsert would still fire the statement triggers.
        CONTINUE WHEN NOT EXISTS (
            SELECT 1 FROM unnest(v_parts) bl WHERE bl.round = v_round AND NOT COALESCE(v_skip[bl.part], FALSE));
        WITH merged AS (
            INSERT INTO device_em.energy_15min
                (bucket, device, tag, domain, phase, channel,
                 sum_val, sample_count, min_val, max_val, source_kind, source_expiry_id,
                 minute_mask, minute_vals)
            SELECT bl.bucket, bl.device, bl.tag, bl.domain, bl.phase, bl.channel,
                   bl.sum_val, bl.sample_count, bl.min_val, bl.max_val, bl.source_kind, bl.source_expiry_id,
                   bl.minute_mask, bl.minute_vals
              FROM unnest(v_parts) bl
             WHERE bl.round = v_round AND NOT COALESCE(v_skip[bl.part], FALSE)
             ORDER BY 1, 2, 3, 4, 5, 6
            ON CONFLICT (bucket, device, tag, domain, phase, channel) DO UPDATE
            SET sum_val = CASE WHEN device_em.energy_15min.source_kind = 'em_sync'
                               THEN device_em.energy_15min.sum_val + EXCLUDED.sum_val
                               ELSE EXCLUDED.sum_val END,
                sample_count = CASE WHEN device_em.energy_15min.source_kind = 'em_sync'
                                    THEN device_em.energy_15min.sample_count + EXCLUDED.sample_count
                                    ELSE EXCLUDED.sample_count END,
                min_val = CASE WHEN device_em.energy_15min.source_kind = 'em_sync'
                               THEN LEAST(device_em.energy_15min.min_val, EXCLUDED.min_val)
                               ELSE EXCLUDED.min_val END,
                max_val = CASE WHEN device_em.energy_15min.source_kind = 'em_sync'
                               THEN GREATEST(device_em.energy_15min.max_val, EXCLUDED.max_val)
                               ELSE EXCLUDED.max_val END,
                minute_mask = CASE WHEN device_em.energy_15min.source_kind = 'em_sync'
                                   THEN device_em.energy_15min.minute_mask | EXCLUDED.minute_mask
                                   ELSE EXCLUDED.minute_mask END,
                minute_vals = CASE WHEN device_em.energy_15min.source_kind = 'em_sync'
                                   THEN device_em.fn_em_merge_minute_vals(
                                            device_em.energy_15min.minute_vals, EXCLUDED.minute_vals)
                                   ELSE EXCLUDED.minute_vals END,
                source_expiry_id = CASE WHEN device_em.energy_15min.source_kind = 'em_sync'
                                        THEN device_em.energy_15min.source_expiry_id
                                        ELSE EXCLUDED.source_expiry_id END,
                source_kind = EXCLUDED.source_kind
            -- Re-checked on the locked row: a minute is added only while its bit is clear.
            WHERE (device_em.energy_15min.source_kind = 'em_sync'
                   AND device_em.energy_15min.minute_mask IS NOT NULL
                   AND device_em.energy_15min.minute_mask & EXCLUDED.minute_mask = 0)
               OR (device_em.energy_15min.source_kind IS DISTINCT FROM 'em_sync'
                   AND EXCLUDED.minute_mask = 32767)
            RETURNING bucket, device, tag, domain, phase, channel
        ),
        -- One set difference, usually empty: an anti-join here ran rows x rows on the planner's 1-row guess.
        missing AS MATERIALIZED (
            SELECT bl.bucket, bl.device, bl.tag, bl.domain, bl.phase, bl.channel
              FROM unnest(v_parts) bl
             WHERE bl.round = v_round AND NOT COALESCE(v_skip[bl.part], FALSE)
            EXCEPT
            SELECT m.bucket, m.device, m.tag, m.domain, m.phase, m.channel
              FROM merged m
        )
        SELECT v_refused || COALESCE(array_agg(bl.part), '{}')
          INTO v_refused
          FROM unnest(v_parts) bl
         WHERE bl.round = v_round AND NOT COALESCE(v_skip[bl.part], FALSE)
           AND EXISTS (
               SELECT 1 FROM missing m
                WHERE m.bucket = bl.bucket AND m.device = bl.device AND m.tag = bl.tag
                  AND m.domain = bl.domain AND m.phase IS NOT DISTINCT FROM bl.phase
                  AND m.channel IS NOT DISTINCT FROM bl.channel);
    END LOOP;

    IF cardinality(v_refused) > 0 THEN
        -- Another writer changed the block after the write staged it: its readings are held, as the write would hold them.
        INSERT INTO device_em.em_record_hold
            (device, channel, tag, domain, phase, ts, val, sample_period, source, pull_from, reason)
        SELECT s.device, s.channel, u.tag, u.domain, u.phase, to_timestamp(u.ts), u.val, u.period, s.source,
               s.pull_from, 'overlap'
          FROM device_em.em_history_stage s
         CROSS JOIN LATERAL unnest(s.tag, s.domain, s.phase, s.ts, s.val, s.period)
               AS u(tag, domain, phase, ts, val, period)
          JOIN unnest(v_parts) bl
            ON bl.part = ANY(v_refused)
           AND bl.stage_id = s.id
           AND bl.bucket = time_bucket(INTERVAL '15 min', to_timestamp(u.ts))
           AND bl.tag = u.tag AND bl.domain = u.domain AND bl.phase IS NOT DISTINCT FROM u.phase
         WHERE s.id = ANY(v_ids)
         ORDER BY 1, 2, 6, 3
        ON CONFLICT DO NOTHING;

        -- The write counted these minutes as recorded; held, they are not, so completeness reports them missing.
        UPDATE device_em.sync y
           SET recorded = y.recorded - l.span
          FROM (
              SELECT x.device, x.channel, range_agg(x.span) AS span
                FROM (
                    SELECT s.device, s.channel, device_em.fn_em_record_span(to_timestamp(u.ts), u.period) AS span,
                           CASE WHEN bool_or(u.tag = 'total_act_energy')
                                THEN bool_or(u.tag = 'total_act_energy' AND bl.part IS NULL)
                                ELSE bool_and(bl.part IS NULL) END AS kept
                      FROM device_em.em_history_stage s
                     CROSS JOIN LATERAL unnest(s.tag, s.domain, s.phase, s.ts, s.val, s.period)
                           AS u(tag, domain, phase, ts, val, period)
                      LEFT JOIN unnest(v_parts) bl
                        ON bl.part = ANY(v_refused)
                       AND bl.stage_id = s.id
                       AND bl.bucket = time_bucket(INTERVAL '15 min', to_timestamp(u.ts))
                       AND bl.tag = u.tag AND bl.domain = u.domain AND bl.phase IS NOT DISTINCT FROM u.phase
                     WHERE s.id = ANY(v_ids)
                     GROUP BY s.device, s.channel, u.ts, 3
                ) x
               WHERE NOT x.kept
               GROUP BY 1, 2
          ) l
         WHERE y.device = l.device
           AND y.channel = l.channel;
    END IF;

    -- Inside the app's writers the revision trigger is off, and a batch of new minutes can build an old day.
    PERFORM pg_notify('fm_energy_revision', l.organization_id)
       FROM device.list l
      WHERE l.id IN (SELECT bl.device FROM unnest(v_parts) bl)
        AND l.organization_id IS NOT NULL;

    DELETE FROM device_em.em_history_stage WHERE id = ANY(v_ids);
    RETURN cardinality(v_parts);
END;
$$;

