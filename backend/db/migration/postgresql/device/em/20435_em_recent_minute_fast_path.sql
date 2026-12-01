--------------UP
-- Unique whole-minute recent rows need no in-batch overlap judge.
SET search_path TO device_em, public;

CREATE OR REPLACE FUNCTION device_em.fn_append_stats_synced_batch_v7(
    p_device           INT[],
    p_tag              VARCHAR(30)[],
    p_domain           VARCHAR(16)[],
    p_phase            VARCHAR(1)[],
    p_channel          SMALLINT[],
    p_ts               BIGINT[],
    p_val              REAL[],
    p_source           VARCHAR(16),
    p_sync_device      INT[],
    p_sync_created     BIGINT[],
    p_sync_channel     INT[],
    p_period           INT[],
    p_gap_device       INT[],
    p_gap_channel      INT[],
    p_gap_from         BIGINT[],
    p_gap_to           BIGINT[],
    p_close_grace_ms   INT,
    p_late_debounce_ms INT
)
RETURNS BIGINT
LANGUAGE plpgsql
-- A merged block can sit in a compressed energy_15min chunk.
SET timescaledb.max_tuples_decompressed_per_dml_transaction TO '0'
SET fm.energy_writer TO 'app'
-- At the 4 MB server default the per-block sorts of a history batch spill to temporary files.
SET work_mem TO '32MB'
AS $$
DECLARE
    v_horizon     TIMESTAMPTZ := device_em.fn_stats_retention_horizon();
    -- Cut on a block edge, so no block is part raw and part merged.
    v_fold_before TIMESTAMPTZ := time_bucket(INTERVAL '15 min', v_horizon);
    v_want_device INT[];
    v_want_chan   INT[];
    v_dev         INT[];
    v_ch          INT[];
    v_created     BIGINT[];
    v_rec         tstzmultirange[];
    v_per         INT[];
    v_closed      TIMESTAMPTZ[];
    v_rawb        tstzmultirange[];
    v_fast        BOOLEAN;
    v_new_created BIGINT[];
    v_written     tstzmultirange[];
    v_touched     tstzmultirange[];
    v_count       BIGINT;
    v_old_lo      TIMESTAMPTZ;
    v_old_hi      TIMESTAMPTZ;
    v_old_dev     INT[];
    v_clean       BOOLEAN;
    v_recent_minutes BOOLEAN;
BEGIN
    -- Retention waits for this writer, as it waits for the rollup worker.
    LOCK TABLE ONLY device_em.stats IN ROW EXCLUSIVE MODE;
    IF p_period IS NOT NULL AND (
        cardinality(p_period) <> cardinality(p_ts)
        OR EXISTS (SELECT 1 FROM unnest(p_period) p WHERE p <= 0)
    ) THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'EM_SYNC_PERIOD_INVALID';
    END IF;
    IF cardinality(p_gap_device) IS DISTINCT FROM cardinality(p_gap_channel)
       OR cardinality(p_gap_device) IS DISTINCT FROM cardinality(p_gap_from)
       OR cardinality(p_gap_device) IS DISTINCT FROM cardinality(p_gap_to)
       OR EXISTS (
           SELECT 1 FROM unnest(p_gap_from, p_gap_to) AS g(gap_from, gap_to)
            WHERE g.gap_to <= g.gap_from
       ) THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'EM_SYNC_GAP_INVALID';
    END IF;
    IF p_close_grace_ms IS NULL OR p_close_grace_ms < 0
       OR p_late_debounce_ms IS NULL OR p_late_debounce_ms < 0 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'EM_ROLLUP_TIMING_INVALID';
    END IF;
    -- Coverage is per channel; a record without one has no row to lock.
    IF EXISTS (SELECT 1 FROM unnest(p_device, p_channel) AS u(device, channel)
                WHERE u.device IS NULL OR u.channel IS NULL)
       OR EXISTS (SELECT 1 FROM unnest(p_sync_device, p_sync_channel) AS u(device, channel)
                   WHERE u.device IS NULL OR u.channel IS NULL)
       OR EXISTS (SELECT 1 FROM unnest(p_gap_device, p_gap_channel) AS u(device, channel)
                   WHERE u.device IS NULL OR u.channel IS NULL) THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'EM_SYNC_CHANNEL_INVALID';
    END IF;

    -- The batch's channels, locked in one order so writers never wait in a cycle.
    SELECT array_agg(k.device ORDER BY k.device, k.channel),
           array_agg(k.channel ORDER BY k.device, k.channel)
      INTO v_want_device, v_want_chan
      FROM (
          SELECT u.device, u.channel::INT AS channel
            FROM unnest(p_device, p_channel) AS u(device, channel)
          UNION
          SELECT u.device, u.channel
            FROM unnest(p_sync_device, p_sync_channel) AS u(device, channel)
          UNION
          SELECT u.device, u.channel
            FROM unnest(p_gap_device, p_gap_channel) AS u(device, channel)
      ) k;
    IF v_want_device IS NULL THEN
        RETURN 0;
    END IF;
    -- A row deleted between the insert and the lock (hardware replaced) is inserted again.
    LOOP
        INSERT INTO device_em.sync (device, channel, created)
        SELECT k.device, k.channel, NULL
          FROM unnest(v_want_device, v_want_chan) AS k(device, channel)
         ORDER BY 1, 2
        ON CONFLICT (device, channel) DO NOTHING;
        SELECT array_agg(l.device ORDER BY l.device, l.channel),
               array_agg(l.channel ORDER BY l.device, l.channel),
               array_agg(l.created ORDER BY l.device, l.channel),
               array_agg(l.recorded ORDER BY l.device, l.channel),
               array_agg(l.period ORDER BY l.device, l.channel),
               array_agg(l.closed_to ORDER BY l.device, l.channel)
          INTO v_dev, v_ch, v_created, v_rec, v_per, v_closed
          FROM (
              SELECT s.device, s.channel, s.created, s.recorded, s.period, s.closed_to
                FROM device_em.sync s
                JOIN unnest(v_want_device, v_want_chan) AS k(device, channel)
                  ON s.device = k.device
                 AND s.channel = k.channel
               ORDER BY s.device, s.channel
                 FOR UPDATE OF s
          ) l;
        EXIT WHEN cardinality(v_dev) = cardinality(v_want_device);
    END LOOP;
    FOR i IN 1 .. cardinality(v_dev) LOOP
        IF v_rec[i] IS NULL THEN
            v_rec[i] := device_em.fn_em_stats_coverage(
                v_dev[i], v_ch[i],
                device_em.fn_em_coverage_floor(v_created[i], v_horizon));
        END IF;
    END LOOP;

    -- Device gaps: time the meter says it has no record for.
    INSERT INTO device_em.em_device_gap (device, channel, gap_from, gap_to)
    SELECT g.device, g.channel, to_timestamp(g.gap_from), to_timestamp(max(g.gap_to))
      FROM unnest(p_gap_device, p_gap_channel, p_gap_from, p_gap_to)
           AS g(device, channel, gap_from, gap_to)
     GROUP BY g.device, g.channel, g.gap_from
     ORDER BY 1, 2, 3
    ON CONFLICT (device, channel, gap_from)
    DO UPDATE SET gap_to = GREATEST(device_em.em_device_gap.gap_to, EXCLUDED.gap_to);

    -- Constant bounds, so the stored blocks are read in one pass whose chunks are excluded once, not once per block.
    -- Every row's device is a locked channel's device: a device with no old row only widens the read, never a match.
    SELECT time_bucket(INTERVAL '15 min', to_timestamp(min(u.ts))),
           time_bucket(INTERVAL '15 min', to_timestamp(max(u.ts))),
           (SELECT array_agg(DISTINCT d) FROM unnest(v_dev) AS d)
      INTO v_old_lo, v_old_hi, v_old_dev
      FROM unnest(p_ts) AS u(ts)
     WHERE to_timestamp(u.ts) < v_fold_before;

    -- A record before the fold edge is never raw tier: the coverage test below would only confirm that.
    IF v_old_lo IS NOT NULL THEN
        v_fast := FALSE;
    ELSE
    -- Records that meet no stored time and no merged block: one coverage test per channel, never per row.
    SELECT COALESCE(bool_and(t.raw_tier AND NOT (c.recorded && t.spans)), TRUE)
      INTO v_fast
      FROM (
          SELECT u.device, u.channel,
                 bool_and(COALESCE(to_timestamp(u.ts) >= v_fold_before, TRUE)) AS raw_tier,
                 range_agg(tstzrange(to_timestamp(u.ts),
                                     to_timestamp(u.ts) + make_interval(secs => GREATEST(COALESCE(u.period, 60), 60)))) AS spans
            FROM unnest(p_device, p_channel, p_ts, p_period) AS u(device, channel, ts, period)
           GROUP BY 1, 2
      ) t
      JOIN unnest(v_dev, v_ch, v_rec) AS c(device, channel, recorded)
        ON c.device = t.device
       AND c.channel = t.channel;
    END IF;

    IF v_fast THEN
    v_recent_minutes := FALSE;
    IF p_source = 'em_sync' AND cardinality(p_device) = ALL(ARRAY[
        cardinality(p_tag), cardinality(p_domain), cardinality(p_phase), cardinality(p_channel),
        cardinality(p_ts), cardinality(p_val), cardinality(p_period)]) THEN
        -- The old judge would mark every row raw when whole minutes have no repeated full-key slot.
        WITH minutes AS MATERIALIZED (
            SELECT u.device, u.tag, u.domain, u.phase, u.channel, to_timestamp(u.ts) AS ts, u.val, u.period,
                   time_bucket(INTERVAL '15 min', to_timestamp(u.ts)) AS bucket
              FROM unnest(p_device, p_tag, p_domain, p_phase, p_channel, p_ts, p_val, p_period)
                   AS u(device, tag, domain, phase, channel, ts, val, period)
        )
        SELECT COALESCE(bool_and(k.clean AND bit_count(k.bits::BIT(15)) = k.readings), FALSE)
          INTO v_recent_minutes
          FROM (
              SELECT m.device, m.tag, m.domain, m.phase, m.channel, m.bucket,
                     count(*) AS readings,
                     bit_or(device_em.fn_em_minute_bits(m.ts, m.period, m.bucket)) AS bits,
                     bool_and(COALESCE(m.tag IS NOT NULL AND m.domain IS NOT NULL
                                       AND m.period = 60 AND EXTRACT(EPOCH FROM m.ts) % 60 = 0
                                       AND m.val NOT IN ('NaN'::real, 'Infinity'::real, '-Infinity'::real)
                                       AND m.ts + INTERVAL '1 minute' <= m.bucket + INTERVAL '15 min', FALSE)) AS clean
                FROM minutes m
               GROUP BY m.device, m.tag, m.domain, m.phase, m.channel, m.bucket
          ) k;
    END IF;
    -- New time only: nothing is stored there, so only the batch itself can repeat or overlap.
    WITH chan AS (
        SELECT c.device, c.channel, c.created, c.recorded
          FROM unnest(v_dev, v_ch, v_created, v_rec)
               AS c(device, channel, created, recorded)
    ),
    pulls AS (
        SELECT u.device, u.channel, max(u.created) AS created
          FROM unnest(p_sync_device, p_sync_channel, p_sync_created) AS u(device, channel, created)
         GROUP BY 1, 2
    ),
    batch AS (
        SELECT u.device, u.tag, u.domain, u.phase, u.channel,
               u._ts, to_timestamp(u._ts) AS ts, u.val, u.period,
               device_em.fn_em_record_span(to_timestamp(u._ts), u.period) AS span,
               time_bucket(INTERVAL '15 min', to_timestamp(u._ts)) AS bucket,
               device_em.fn_em_minute_bits(to_timestamp(u._ts), u.period,
                                           time_bucket(INTERVAL '15 min', to_timestamp(u._ts))) AS bits,
               CASE WHEN u.val IS NULL OR u.val IN ('NaN'::real, 'Infinity'::real, '-Infinity'::real)
                        THEN 'not_finite'
                    WHEN u.period IS NULL OR u.period % 60 <> 0
                         OR EXTRACT(EPOCH FROM to_timestamp(u._ts)
                                    - time_bucket(INTERVAL '15 min', to_timestamp(u._ts)))::BIGINT % 60 <> 0
                         OR to_timestamp(u._ts) + make_interval(secs => u.period)
                            > time_bucket(INTERVAL '15 min', to_timestamp(u._ts)) + INTERVAL '15 min'
                        THEN 'unaligned'
               END AS bad,
               row_number() OVER w AS rn,
               u.val IS NOT DISTINCT FROM first_value(u.val) OVER w
               AND u.period IS NOT DISTINCT FROM first_value(u.period) OVER w AS same,
               dense_rank() OVER (ORDER BY u.device, u.tag, u.domain, u.phase, u.channel,
                                  time_bucket(INTERVAL '15 min', to_timestamp(u._ts))) AS key_id
          FROM unnest(p_device, p_tag, p_domain, p_phase, p_channel, p_ts, p_val, p_period)
               AS u(device, tag, domain, phase, channel, _ts, val, period)
         WHERE NOT v_recent_minutes
        WINDOW w AS (PARTITION BY u.device, u.tag, u.domain, u.phase, u.channel,
                                  time_bucket(INTERVAL '15 min', to_timestamp(u._ts)), u._ts
                     ORDER BY u.val, u.period)
    ),
    ranked AS (
        -- The same order as the batch window, so one sort serves both.
        SELECT b.*,
               CASE WHEN b.rn > 1 AND b.same THEN 'copy' WHEN b.bad IS NOT NULL THEN b.bad ELSE 'new' END AS pre,
               COALESCE(bit_or(CASE WHEN NOT (b.rn > 1 AND b.same) AND b.bad IS NULL THEN b.bits END) OVER (
                   PARTITION BY b.device, b.tag, b.domain, b.phase, b.channel, b.bucket
                   ORDER BY b._ts, b.val, b.period, b.rn ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS earlier_all,
               bool_or(NOT (b.rn > 1 AND b.same) AND b.bad IS NULL AND b.period > 60) OVER (
                   PARTITION BY b.device, b.tag, b.domain, b.phase, b.channel, b.bucket) AS multi,
               row_number() OVER (
                   PARTITION BY b.device, b.tag, b.domain, b.phase, b.channel, b.bucket
                   ORDER BY b._ts, b.val, b.period, b.rn) AS pos
          FROM batch b
    ),
    accepted AS (
        -- Blocks with a record longer than a minute, usually none: only records accepted before block later minutes.
        SELECT a.key_id, f.pos, f.before
          FROM (
              SELECT r.key_id, array_agg(r.bits ORDER BY r.pos) AS bits, array_agg(r.pre = 'new' ORDER BY r.pos) AS cand
                FROM ranked r
               WHERE r.multi
               GROUP BY r.key_id
          ) a
         CROSS JOIN LATERAL unnest(device_em.fn_em_accepted_before(a.bits, a.cand)) WITH ORDINALITY AS f(before, pos)
    ),
    greedy AS (
        -- With one-minute records alone, every earlier candidate is an accepted one.
        SELECT r.*, CASE WHEN r.multi THEN COALESCE(x.before, 0) ELSE r.earlier_all END AS earlier
          FROM ranked r
          LEFT JOIN accepted x
            ON x.key_id = r.key_id
           AND x.pos = r.pos
    ),
    decided AS MATERIALIZED (
        SELECT r.*,
               CASE WHEN r.pre <> 'new' THEN r.pre
                    WHEN r.earlier & r.bits <> 0 THEN
                        CASE WHEN r.rn > 1 AND r.earlier & r.bits = r.bits THEN 'conflict' ELSE 'overlap' END
                    ELSE 'raw'
               END AS action
          FROM greedy r
    ),
    settled AS MATERIALIZED (
        SELECT d.device, d.tag, d.domain, d.phase, d.channel, d.ts, d.val, d.period, d.span, d.bucket, d.rn,
               CASE WHEN x.ts IS NOT NULL AND d.action IN ('raw', 'dup', 'copy')
                    THEN 'conflict' ELSE d.action END AS action
          FROM decided d
          LEFT JOIN (
              SELECT DISTINCT c.device, c.channel, c.ts, COALESCE(c.period, -1) AS period, c.rn
                FROM decided c
               WHERE c.action = 'conflict' AND device_em.fn_em_keeps_minute_vals(c.tag)
          ) x
            ON x.device = d.device
           AND x.channel = d.channel
           AND x.ts = d.ts
           AND x.period = COALESCE(d.period, -1)
           AND x.rn = d.rn
        UNION ALL
        SELECT u.device, u.tag, u.domain, u.phase, u.channel, to_timestamp(u._ts), u.val, u.period,
               device_em.fn_em_record_span(to_timestamp(u._ts), u.period),
               time_bucket(INTERVAL '15 min', to_timestamp(u._ts)), 1::BIGINT, 'raw'
          FROM unnest(p_device, p_tag, p_domain, p_phase, p_channel, p_ts, p_val, p_period)
               AS u(device, tag, domain, phase, channel, _ts, val, period)
         WHERE v_recent_minutes
    ),
    ins AS MATERIALIZED (
        INSERT INTO device_em.stats
            (device, tag, domain, phase, channel, ts, val, source, sample_period)
        SELECT d.device, d.tag, d.domain, d.phase, d.channel, d.ts, d.val, p_source, d.period
          FROM settled d
         WHERE d.action = 'raw'
         ORDER BY d.device, d.tag, d.domain, d.phase, d.channel, d.ts
        RETURNING device, tag, domain, phase, channel, ts
    ),
    held AS (
        INSERT INTO device_em.em_record_hold
            (device, channel, tag, domain, phase, ts, val, sample_period, source, pull_from, reason)
        SELECT f.device, f.channel, f.tag, f.domain, f.phase, f.ts, f.val, f.period, p_source,
               p.created, f.action
          FROM settled f
          LEFT JOIN pulls p
            ON p.device = f.device
           AND p.channel = f.channel
         WHERE f.action NOT IN ('raw', 'dup', 'copy')
         ORDER BY 1, 2, 6, 3
        ON CONFLICT DO NOTHING
        RETURNING 1
    ),
    recs AS (
        SELECT f.device, f.channel::INT AS channel, f.span,
               CASE WHEN bool_or(f.tag = 'total_act_energy')
                    THEN bool_or(f.tag = 'total_act_energy' AND f.action IN ('raw', 'dup', 'copy'))
                    ELSE bool_and(f.action IN ('raw', 'dup', 'copy')) END AS kept,
               CASE WHEN bool_or(f.tag = 'total_act_energy')
                    THEN bool_or(f.tag = 'total_act_energy' AND f.action = 'raw')
                    ELSE bool_or(f.action = 'raw') END AS written,
               bool_or(f.action NOT IN ('raw', 'dup', 'copy', 'conflict')) AS held,
               f.ts,
               bool_or(f.action = 'raw' AND f.tag = 'total_act_energy') AS raw_energy,
               max(f.period) FILTER (WHERE f.action = 'raw' AND f.tag = 'total_act_energy') AS raw_period
          FROM settled f
         GROUP BY f.device, f.channel, f.ts, f.span
    ),
    added AS (
        SELECT r.device, r.channel,
               range_agg(r.span) FILTER (WHERE r.kept) AS span,
               range_agg(r.span) FILTER (WHERE r.kept AND r.written) AS written,
               range_agg(r.span) FILTER (WHERE NOT r.kept AND r.held) AS held,
               -- The newest raw energy record of each channel carries its period: one pass, no per-channel probe.
               max(r.ts) FILTER (WHERE r.raw_energy) AS np_ts,
               (array_agg(r.raw_period ORDER BY r.ts DESC) FILTER (WHERE r.raw_energy))[1] AS np_period
          FROM recs r
         GROUP BY 1, 2
    ),
    cov AS (
        SELECT c.device, c.channel, c.created,
               c.recorded + COALESCE(a.span, '{}'::tstzmultirange) AS recorded,
               COALESCE(a.held, '{}'::tstzmultirange) AS held,
               COALESCE(a.written, '{}'::tstzmultirange) AS written,
               a.np_ts, a.np_period,
               COALESCE(a.held, '{}'::tstzmultirange) AS touched
          FROM chan c
          LEFT JOIN added a
            ON a.device = c.device
           AND a.channel = c.channel
    ),
    held_gaps AS (
        -- Held records and device gaps past each watermark, read for every channel in one pass, not once per channel.
        SELECT x.device, x.channel, range_agg(x.span) AS spans
          FROM (
              SELECT h.device, c.channel, device_em.fn_em_record_span(h.ts, h.sample_period) AS span
                FROM chan c
                JOIN device_em.em_record_hold h
                  ON h.device = c.device
                 AND h.channel = c.channel
                 AND h.reason <> 'conflict'
                 AND h.ts >= to_timestamp(c.created) - INTERVAL '1 hour'
              UNION ALL
              SELECT g.device, c.channel, tstzrange(g.gap_from, g.gap_to)
                FROM chan c
                JOIN device_em.em_device_gap g
                  ON g.device = c.device
                 AND g.channel = c.channel
                 AND g.gap_to > to_timestamp(c.created)
          ) x
         GROUP BY 1, 2
    ),
    mark AS MATERIALIZED (
        SELECT v.device, v.channel, v.created AS old_created, v.recorded, v.written, v.touched,
               v.np_ts, v.np_period,
               CASE WHEN v.created IS NULL THEN NULL
                    ELSE GREATEST(v.created, COALESCE((
                        SELECT floor(EXTRACT(EPOCH FROM upper(p)))::BIGINT
                          FROM unnest(v.recorded + v.held + COALESCE(o.spans, '{}'::tstzmultirange)) AS p
                         WHERE p @> to_timestamp(v.created)
                   ), v.created))
               END AS created
          FROM cov v
          LEFT JOIN held_gaps o
            ON o.device = v.device
           AND o.channel = v.channel
    ),
    rawb AS (
        SELECT i.device, i.channel::INT AS channel,
               range_agg(tstzrange(time_bucket(INTERVAL '15 min', i.ts),
                                   time_bucket(INTERVAL '15 min', i.ts) + INTERVAL '15 min')) AS b
          FROM ins i
         GROUP BY 1, 2
    ),
    upd AS (
        UPDATE device_em.sync s
           SET recorded = m.recorded,
               created = m.created,
               period = CASE WHEN m.np_ts >= COALESCE(s.period_at, '-infinity') THEN m.np_period ELSE s.period END,
               period_at = CASE WHEN m.np_ts >= COALESCE(s.period_at, '-infinity') THEN m.np_ts ELSE s.period_at END
          FROM mark m
         WHERE s.device = m.device
           AND s.channel = m.channel
           AND (s.recorded IS DISTINCT FROM m.recorded
                OR s.created IS DISTINCT FROM m.created
                OR m.np_ts >= COALESCE(s.period_at, '-infinity'))
        RETURNING 1
    )
    SELECT (SELECT count(*) FROM settled f WHERE f.action = 'raw'),
           array_agg(m.created ORDER BY m.device, m.channel),
           array_agg(m.written ORDER BY m.device, m.channel),
           array_agg(m.touched ORDER BY m.device, m.channel),
           array_agg(rb.b ORDER BY m.device, m.channel)
      INTO v_count, v_new_created, v_written, v_touched, v_rawb
      FROM mark m
      LEFT JOIN rawb rb
        ON rb.device = m.device
       AND rb.channel = m.channel
     CROSS JOIN (SELECT count(*) FROM held) ensure_held_exec
     CROSS JOIN (SELECT count(*) FROM upd) ensure_upd_exec;

    ELSE
    -- Every reading is whole old minutes, once each, in a block that is not queued and has none of them yet:
    -- the judging below would merge every one, so it is skipped. Any other batch is judged.
    WITH k AS MATERIALIZED (
        SELECT x.device, x.tag, x.domain, x.phase, x.channel, to_timestamp(x.b0) AS bucket,
               -- fn_em_minute_bits in whole seconds: the record's minutes from its offset in the block.
               bit_or((1 << (GREATEST(x.off / 60, LEAST(14, (x.off + COALESCE(x.period, 0) + 59) / 60 - 1)) + 1)::INT)
                      - (1 << (x.off / 60)::INT)) AS bits,
               count(*) AS readings,
               min(x.ts) AS lo,
               max(x.ts + x.period) AS hi,
               bool_and(COALESCE(to_timestamp(x.ts) < v_fold_before AND x.period = 60 AND x.ts % 60 = 0
                                 AND x.val NOT IN ('NaN'::real, 'Infinity'::real, '-Infinity'::real),
                                 FALSE)) AS clean
          FROM (
              -- The 15-minute block and the offset in it as integers: time_bucket's floor on epoch seconds.
              SELECT u.*, u.ts - (u.ts % 900 + 900) % 900 AS b0, (u.ts % 900 + 900) % 900 AS off
                FROM unnest(p_device, p_tag, p_domain, p_phase, p_channel, p_ts, p_val, p_period)
                     AS u(device, tag, domain, phase, channel, ts, val, period)
          ) x
         GROUP BY x.device, x.tag, x.domain, x.phase, x.channel, x.b0
    ),
    dirty AS MATERIALIZED (
        SELECT r.bucket, r.device, r.tag, r.domain, r.phase, r.channel
          FROM device_em.rollup_dirty r
         WHERE r.bucket BETWEEN v_old_lo AND v_old_hi
           AND r.device = ANY(v_old_dev)
           AND r.blocked_at IS NULL
           AND r.abandoned_at IS NULL
    ),
    stored AS MATERIALIZED (
        SELECT e.bucket, e.device, e.tag, e.domain, e.phase, e.channel, e.source_kind, e.minute_mask
          FROM device_em.energy_15min e
         WHERE e.bucket BETWEEN v_old_lo AND v_old_hi
           AND e.device = ANY(v_old_dev)
    )
    -- The stored blocks are read only when the readings alone pass.
    -- Whole minutes of one block each set their own minute bit: as many bits as readings means no minute twice.
    SELECT bool_and(k.clean AND bit_count(k.bits::BIT(15)) = k.readings)
           AND NOT EXISTS (
               SELECT 1
                 FROM k
                 JOIN dirty q
                   ON q.bucket = k.bucket AND q.device = k.device AND q.tag = k.tag AND q.domain = k.domain
                  AND q.phase IS NOT DISTINCT FROM k.phase
                  AND q.channel IS NOT DISTINCT FROM k.channel)
           AND NOT EXISTS (
               SELECT 1
                 FROM k
                 JOIN stored e
                   ON e.bucket = k.bucket AND e.device = k.device AND e.tag = k.tag AND e.domain = k.domain
                  AND e.phase IS NOT DISTINCT FROM k.phase
                  AND e.channel IS NOT DISTINCT FROM k.channel
                WHERE NOT COALESCE(e.source_kind = 'em_sync' AND e.minute_mask & k.bits = 0, FALSE))
           -- A staged write meets these times (a re-pull): it is built first and the batch judged.
           AND NOT EXISTS (
               SELECT 1
                 FROM (SELECT k.device, k.channel, min(k.lo) AS lo, max(k.hi) AS hi FROM k GROUP BY 1, 2) c
                 JOIN device_em.em_history_stage s
                   ON s.device = c.device
                  AND s.channel = c.channel
                  AND s.span && tstzrange(to_timestamp(c.lo), to_timestamp(c.hi)))
      INTO v_clean
      FROM k;

    IF v_clean THEN
    WITH chan AS (
        SELECT c.device, c.channel, c.created, c.recorded
          FROM unnest(v_dev, v_ch, v_created, v_rec)
               AS c(device, channel, created, recorded)
    ),
    pulls AS (
        SELECT u.device, u.channel, max(u.created) AS created
          FROM unnest(p_sync_device, p_sync_channel, p_sync_created) AS u(device, channel, created)
         GROUP BY 1, 2
    ),
    settled AS MATERIALIZED (
        SELECT u.device, u.tag, u.domain, u.phase, u.channel, u._ts, u.val, u.period
          FROM unnest(p_device, p_tag, p_domain, p_phase, p_channel, p_ts, p_val, p_period)
               AS u(device, tag, domain, phase, channel, _ts, val, period)
    ),
    staged AS (
        -- One row per channel: its blocks are built from these inputs once the channel's pull leaves their day.
        INSERT INTO device_em.em_history_stage
            (device, channel, span, source, expiry_id, pull_from, tag, domain, phase, ts, val, period)
        SELECT d.device, d.channel,
               -- The clean check proved every row is a whole minute, so only channel bounds need timestamps.
               tstzrange(to_timestamp(min(d._ts)), to_timestamp(max(d._ts)) + make_interval(secs => 60)), p_source,
               (SELECT COALESCE(max(x.id), 0) FROM device_em.stats_expiry x), p.created,
               array_agg(d.tag), array_agg(d.domain), array_agg(d.phase),
               array_agg(d._ts), array_agg(d.val), array_agg(d.period)
          FROM settled d
          LEFT JOIN pulls p
            ON p.device = d.device
           AND p.channel = d.channel
         GROUP BY d.device, d.channel, p.created
        RETURNING 1
    ),
    recs AS (
        -- Every reading here is merged, so each record's time is kept and written and none is held:
        -- one row per record, its tags folded, is all the coverage needs.
        SELECT DISTINCT d.device, d.channel::INT AS channel, d._ts, d.period
          FROM settled d
    ),
    added AS (
        SELECT r.device, r.channel,
               range_agg(device_em.fn_em_record_span(to_timestamp(r._ts), r.period)) AS span,
               range_agg(tstzrange(time_bucket(INTERVAL '15 min', to_timestamp(r._ts)),
                                   time_bucket(INTERVAL '15 min', to_timestamp(r._ts)) + INTERVAL '15 min')) AS blocks
          FROM recs r
         GROUP BY 1, 2
    ),
    cov AS (
        SELECT c.device, c.channel, c.created,
               c.recorded + COALESCE(a.span, '{}'::tstzmultirange) AS recorded,
               '{}'::tstzmultirange AS held,
               COALESCE(a.span, '{}'::tstzmultirange) AS written,
               -- Below the old watermark everything is covered, a gap or held; before it lies time never asked for.
               COALESCE(a.blocks, '{}'::tstzmultirange)
                   * tstzmultirange(tstzrange(to_timestamp(c.created), NULL)) AS touched
          FROM chan c
          LEFT JOIN added a
            ON a.device = c.device
           AND a.channel = c.channel
    ),
    held_gaps AS (
        -- Held records and device gaps past each watermark, read for every channel in one pass, not once per channel.
        SELECT x.device, x.channel, range_agg(x.span) AS spans
          FROM (
              SELECT h.device, c.channel, device_em.fn_em_record_span(h.ts, h.sample_period) AS span
                FROM chan c
                JOIN device_em.em_record_hold h
                  ON h.device = c.device
                 AND h.channel = c.channel
                 AND h.reason <> 'conflict'
                 AND h.ts >= to_timestamp(c.created) - INTERVAL '1 hour'
              UNION ALL
              SELECT g.device, c.channel, tstzrange(g.gap_from, g.gap_to)
                FROM chan c
                JOIN device_em.em_device_gap g
                  ON g.device = c.device
                 AND g.channel = c.channel
                 AND g.gap_to > to_timestamp(c.created)
          ) x
         GROUP BY 1, 2
    ),
    mark AS MATERIALIZED (
        SELECT v.device, v.channel, v.created AS old_created, v.recorded, v.written, v.touched,
               CASE WHEN v.created IS NULL THEN NULL
                    ELSE GREATEST(v.created, COALESCE((
                        SELECT floor(EXTRACT(EPOCH FROM upper(p)))::BIGINT
                          FROM unnest(v.recorded + v.held + COALESCE(o.spans, '{}'::tstzmultirange)) AS p
                         WHERE p @> to_timestamp(v.created)
                   ), v.created))
               END AS created
          FROM cov v
          LEFT JOIN held_gaps o
            ON o.device = v.device
           AND o.channel = v.channel
    ),
    upd AS (
        -- No raw energy record is written here, so the stored period stays as it is.
        UPDATE device_em.sync s
           SET recorded = m.recorded,
               created = m.created
          FROM mark m
         WHERE s.device = m.device
           AND s.channel = m.channel
           AND (s.recorded IS DISTINCT FROM m.recorded
                OR s.created IS DISTINCT FROM m.created)
        RETURNING 1
    )
    SELECT (SELECT count(*) FROM settled),
           array_agg(m.created ORDER BY m.device, m.channel),
           array_agg(m.written ORDER BY m.device, m.channel),
           array_agg(m.touched ORDER BY m.device, m.channel),
           -- Nothing raw was written: one empty entry per channel, as the judged path leaves it.
           array_agg(NULL::tstzmultirange ORDER BY m.device, m.channel)
      INTO v_count, v_new_created, v_written, v_touched, v_rawb
      FROM mark m
     CROSS JOIN (SELECT count(*) FROM staged) ensure_staged_exec
     CROSS JOIN (SELECT count(*) FROM upd) ensure_upd_exec;

    ELSE
    -- The judged path reads stored blocks, so the pulled channels' staged writes are built first, in write order.
    -- A live write never builds them; a live minute in old time, rare, merges first and the staged write it meets is held.
    PERFORM device_em.fn_em_history_stage_build(
        array_agg(x.device), array_agg(x.channel), array_agg('infinity'::TIMESTAMPTZ))
       FROM (SELECT DISTINCT u.device, u.channel FROM unnest(p_sync_device, p_sync_channel) AS u(device, channel)) x;
    WITH chan AS (
        -- The stored period; the raw lookup only for a channel that has none yet.
        SELECT c.device, c.channel, c.created, c.recorded,
               COALESCE(c.period, device_em.fn_em_channel_period(c.device, c.channel)) AS period
          FROM unnest(v_dev, v_ch, v_created, v_rec, v_per)
               AS c(device, channel, created, recorded, period)
    ),
    pulls AS (
        SELECT u.device, u.channel, max(u.created) AS created
          FROM unnest(p_sync_device, p_sync_channel, p_sync_created) AS u(device, channel, created)
         GROUP BY 1, 2
    ),
    batch AS MATERIALIZED (
        SELECT u.device, u.tag, u.domain, u.phase, u.channel,
               to_timestamp(u._ts) AS ts, u.val, u.period,
               device_em.fn_em_record_span(to_timestamp(u._ts), u.period) AS span,
               time_bucket(INTERVAL '15 min', to_timestamp(u._ts)) AS bucket,
               COALESCE(to_timestamp(u._ts) < v_fold_before, FALSE) AS old,
               device_em.fn_em_minute_bits(to_timestamp(u._ts), u.period,
                                           time_bucket(INTERVAL '15 min', to_timestamp(u._ts))) AS bits,
               floor(EXTRACT(EPOCH FROM to_timestamp(u._ts)
                     - time_bucket(INTERVAL '15 min', to_timestamp(u._ts))) / 60)::INT + 1 AS slot,
               row_number() OVER w AS rn,
               u.val IS NOT DISTINCT FROM first_value(u.val) OVER w
               AND u.period IS NOT DISTINCT FROM first_value(u.period) OVER w AS same,
               -- One id per stored block and per record, so each is looked up once, never per row.
               dense_rank() OVER (ORDER BY u.device, u.tag, u.domain, u.phase, u.channel,
                                  time_bucket(INTERVAL '15 min', to_timestamp(u._ts))) AS key_id,
               dense_rank() OVER (ORDER BY u.device, u.channel,
                                  time_bucket(INTERVAL '15 min', to_timestamp(u._ts)), u._ts, u.period) AS rec_id,
               dense_rank() OVER (ORDER BY u.device, u.channel,
                                  time_bucket(INTERVAL '15 min', to_timestamp(u._ts))) AS cell_id
          FROM unnest(p_device, p_tag, p_domain, p_phase, p_channel, p_ts, p_val, p_period)
               AS u(device, tag, domain, phase, channel, _ts, val, period)
        -- The bucket follows from the time, so partitioning by it too changes no group and lets one sort serve key_id.
        WINDOW w AS (PARTITION BY u.device, u.tag, u.domain, u.phase, u.channel,
                                  time_bucket(INTERVAL '15 min', to_timestamp(u._ts)), u._ts
                     ORDER BY u.val, u.period)
    ),
    cells AS MATERIALIZED (
        -- Minutes of each touched block that coverage meets, read once per block: a large coverage is never tested per row.
        -- Kept as an array by cell id, so rows read it by position, never through a join.
        SELECT array_agg(device_em.fn_em_cover_bits(c.recorded, k.bucket, TRUE) ORDER BY k.cell_id) AS cov_any
          FROM (SELECT DISTINCT b.cell_id, b.device, b.channel, b.bucket FROM batch b) k
          JOIN chan c
            ON c.device = k.device
           AND c.channel = k.channel
    ),
    dirty AS MATERIALIZED (
        -- Old blocks the rollup still computes, read once for the batch's devices and old range.
        SELECT TRUE AS queued, r.bucket, r.device, r.tag, r.domain, r.phase, r.channel
          FROM device_em.rollup_dirty r
         WHERE r.bucket BETWEEN v_old_lo AND v_old_hi
           AND r.device = ANY(v_old_dev)
           AND r.blocked_at IS NULL
           AND r.abandoned_at IS NULL
    ),
    stored AS MATERIALIZED (
        -- Stored old blocks, read once; materialized so no per-block probe pays chunk exclusion again.
        -- The device filter keeps a compressed chunk to its segments of these devices.
        SELECT e.bucket, e.device, e.tag, e.domain, e.phase, e.channel,
               e.source_kind, e.minute_mask, e.minute_vals, e.sample_count
          FROM device_em.energy_15min e
         WHERE e.bucket BETWEEN v_old_lo AND v_old_hi
           AND e.device = ANY(v_old_dev)
    ),
    blockinfo AS MATERIALIZED (
        -- Each stored block once, by its unique key: whether the rollup still computes it, else its stored row.
        -- Both keys are unique with NULLS NOT DISTINCT, so a block meets at most one row of each.
        SELECT k.key_id, k.old, COALESCE(q.queued, FALSE) AS queued,
               e.bucket IS NOT NULL AS has_row, e.source_kind, e.minute_mask, e.minute_vals, e.sample_count
          FROM (SELECT DISTINCT ON (b.key_id) b.key_id, b.bucket, b.device, b.tag, b.domain, b.phase, b.channel, b.old
                  FROM batch b
                 ORDER BY b.key_id) k
          LEFT JOIN dirty q
            ON k.old
           AND q.bucket = k.bucket AND q.device = k.device AND q.tag = k.tag AND q.domain = k.domain
           AND q.phase IS NOT DISTINCT FROM k.phase
           AND q.channel IS NOT DISTINCT FROM k.channel
          LEFT JOIN stored e
            ON k.old AND q.queued IS NULL
           AND e.bucket = k.bucket AND e.device = k.device AND e.tag = k.tag AND e.domain = k.domain
           AND e.phase IS NOT DISTINCT FROM k.phase
           AND e.channel IS NOT DISTINCT FROM k.channel
    ),
    blockarr AS MATERIALIZED (
        -- The same by key id, as arrays; a row reads its block by position. Fixed-width with no NULL element,
        -- so a position is read directly: one NULL or text element made every read scan from the start.
        SELECT array_agg(bi.queued ORDER BY bi.key_id) AS queued,
               array_agg(bi.has_row ORDER BY bi.key_id) AS has_row,
               -- 0 no source, 1 em_sync, 2 any other.
               array_agg(CASE WHEN bi.source_kind IS NULL THEN 0 WHEN bi.source_kind = 'em_sync' THEN 1 ELSE 2 END
                         ORDER BY bi.key_id) AS source_code,
               array_agg(bi.minute_mask IS NULL ORDER BY bi.key_id) AS no_mask,
               array_agg(COALESCE(bi.minute_mask, 0) ORDER BY bi.key_id) AS minute_mask,
               array_agg(COALESCE(bi.sample_count, 0) ORDER BY bi.key_id) AS sample_count,
               array_agg(bi.minute_vals IS NOT NULL ORDER BY bi.key_id) AS has_vals,
               -- Bit n-1 set: minute n has no value.
               array_agg((SELECT COALESCE(bit_or(1 << (u.n - 1)::INT), 0)
                            FROM unnest(COALESCE(bi.minute_vals, array_fill(NULL::REAL, ARRAY[15])))
                                 WITH ORDINALITY AS u(v, n)
                           WHERE u.v IS NULL) ORDER BY bi.key_id) AS no_val,
               array_agg(array_replace(COALESCE(bi.minute_vals, array_fill(NULL::REAL, ARRAY[15])), NULL, 0::REAL)
                         ORDER BY bi.key_id) AS vals
          FROM blockinfo bi
    ),
    asks AS MATERIALIZED (
        -- Raw time is read back only around records that meet stored time, one bounded range per channel.
        SELECT b.device, b.channel,
               min(b.ts) - INTERVAL '15 min' AS lo,
               max(b.ts + make_interval(secs => COALESCE(b.period, 0))) AS hi
          FROM batch b
         CROSS JOIN blockarr ba
         CROSS JOIN cells cl
         WHERE (NOT b.old OR ba.queued[b.key_id])
           AND (b.old OR cl.cov_any[b.cell_id] & b.bits <> 0)
         GROUP BY b.device, b.channel
    ),
    found AS MATERIALIZED (
        -- One index range on (device, ts) per channel, in its own chunks only.
        SELECT a.device, a.channel, st.tag, st.domain, COALESCE(st.phase, '') AS phase_key,
               st.ts AS s_ts, st.val AS s_val, st.sample_period AS s_period
          FROM asks a
         CROSS JOIN LATERAL (
             SELECT x.tag, x.domain, x.phase, x.ts, x.val, x.sample_period
               FROM device_em.stats x
              WHERE x.device = a.device
                AND x.ts > a.lo
                AND x.ts <= a.hi
                AND x.channel = a.channel
                AND x.source = 'em_sync'
             -- Kept as its own scan, so the planner cannot flatten it into a join over every chunk.
             OFFSET 0
         ) st
    ),
    looked AS MATERIALIZED (
        -- Scalars only: the block arrays never travel with a row into a sort.
        SELECT b.*, NOT b.old OR ba.queued[b.key_id] AS raw_tier,
               cl.cov_any[b.cell_id] & b.bits <> 0 AS meets_stored,
               CASE WHEN b.val IS NULL OR b.val IN ('NaN'::real, 'Infinity'::real, '-Infinity'::real)
                        THEN 'not_finite'
                    WHEN b.period IS NULL OR b.period % 60 <> 0
                         OR EXTRACT(EPOCH FROM b.ts - b.bucket)::BIGINT % 60 <> 0
                         OR b.ts + make_interval(secs => b.period) > b.bucket + INTERVAL '15 min'
                        THEN 'unaligned'
               END AS bad,
               ba.has_row[b.key_id] AS has_row,
               ba.has_row[b.key_id] AND ba.source_code[b.key_id] <> 1 AS live,
               CASE WHEN NOT ba.has_row[b.key_id] THEN 0
                    WHEN NOT ba.no_mask[b.key_id] THEN ba.minute_mask[b.key_id]
                    WHEN device_em.fn_em_block_proven(ba.sample_count[b.key_id], c.period) THEN 32767
               END AS stored_mask,
               -- NULLIF keeps a row with no source unknown here, as the text comparison did.
               ba.has_row[b.key_id] AND NULLIF(ba.source_code[b.key_id], 0) = 1 AND ba.no_mask[b.key_id]
                   AND NOT device_em.fn_em_block_proven(ba.sample_count[b.key_id], c.period) AS legacy_part,
               ba.has_vals[b.key_id] AS has_vals,
               CASE WHEN ba.no_val[b.key_id] & (1 << (b.slot - 1)) = 0 THEN ba.vals[b.key_id][b.slot] END AS slot_val
          FROM batch b
         CROSS JOIN blockarr ba
         CROSS JOIN cells cl
          JOIN chan c
            ON c.device = b.device
           AND c.channel = b.channel
    ),
    judged AS MATERIALIZED (
        SELECT l.*, f.s_ts, f.s_val, f.s_period,
               bool_or(f.s_ts IS NOT NULL) OVER (PARTITION BY l.rec_id) AS rec_stored
          FROM looked l
          -- The stored value of this very minute, matched by key and time.
          LEFT JOIN found f
            ON f.device = l.device
           AND f.channel = l.channel
           AND f.tag = l.tag
           AND f.domain = l.domain
           AND f.phase_key = COALESCE(l.phase, '')
           AND f.s_ts = l.ts
    ),
    weighed AS (
        -- One rule for raw and merged time: a minute is counted once; anything else is held.
        SELECT j.*,
               CASE WHEN j.rn > 1 AND j.same THEN 'copy'
                    WHEN j.bad IS NOT NULL THEN j.bad
                    WHEN j.raw_tier THEN
                        CASE WHEN j.s_ts IS NOT NULL AND j.s_period IS NOT DISTINCT FROM j.period
                                 THEN CASE WHEN j.s_val IS NOT DISTINCT FROM j.val THEN 'dup' ELSE 'conflict' END
                             WHEN j.s_ts IS NOT NULL THEN 'overlap'
                             WHEN NOT j.meets_stored THEN 'new'
                             -- The stored record lacked this value: it is added. No stored record here: another one overlaps.
                             WHEN j.rec_stored THEN 'new'
                             ELSE 'overlap'
                        END
                    WHEN j.legacy_part THEN 'legacy_block'
                    WHEN j.live THEN 'new'
                    WHEN j.stored_mask & j.bits = j.bits THEN
                        CASE WHEN NOT j.has_vals THEN 'dup'
                             -- A set bit without a value belongs to a longer record.
                             WHEN j.slot_val IS NULL THEN 'overlap'
                             WHEN j.slot_val IS NOT DISTINCT FROM j.val THEN 'dup'
                             ELSE 'conflict'
                        END
                    WHEN j.stored_mask & j.bits <> 0 THEN 'overlap'
                    ELSE 'new'
               END AS pre
          FROM judged j
    ),
    ranked AS (
        -- key_id names the same block as its six key columns, so these windows sort integers, not text.
        SELECT w.*,
               COALESCE(bit_or(CASE WHEN w.pre = 'new' THEN w.bits END) OVER (
                   PARTITION BY w.key_id
                   ORDER BY w.ts, w.rn ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS earlier_all,
               bool_or(w.pre = 'new' AND w.period > 60) OVER (
                   PARTITION BY w.key_id) AS multi,
               row_number() OVER (
                   PARTITION BY w.key_id
                   ORDER BY w.ts, w.rn) AS pos
          FROM weighed w
    ),
    accepted AS (
        -- Blocks with a record longer than a minute, usually none: only records accepted before block later minutes.
        SELECT a.key_id, f.pos, f.before
          FROM (
              SELECT r.key_id, array_agg(r.bits ORDER BY r.pos) AS bits, array_agg(r.pre = 'new' ORDER BY r.pos) AS cand
                FROM ranked r
               WHERE r.multi
               GROUP BY r.key_id
          ) a
         CROSS JOIN LATERAL unnest(device_em.fn_em_accepted_before(a.bits, a.cand)) WITH ORDINALITY AS f(before, pos)
    ),
    greedy AS (
        -- With one-minute records alone, every earlier candidate is an accepted one.
        SELECT r.*, CASE WHEN r.multi THEN COALESCE(x.before, 0) ELSE r.earlier_all END AS earlier
          FROM ranked r
          LEFT JOIN accepted x
            ON x.key_id = r.key_id
           AND x.pos = r.pos
    ),
    decided AS MATERIALIZED (
        SELECT r.*,
               CASE WHEN r.pre <> 'new' THEN r.pre
                    WHEN r.earlier & r.bits <> 0 THEN
                        CASE WHEN r.rn > 1 AND r.earlier & r.bits = r.bits THEN 'conflict' ELSE 'overlap' END
                    WHEN r.raw_tier THEN 'raw'
                    WHEN r.live THEN
                        -- Meter minutes replace a live block only when they fill it.
                        CASE WHEN bit_or(CASE WHEN r.pre = 'new' AND r.earlier & r.bits = 0 THEN r.bits END) OVER (
                                      PARTITION BY r.key_id) = 32767
                             THEN 'merge' ELSE 'live_block' END
                    ELSE 'merge'
               END AS action
          FROM greedy r
    ),
    settled AS MATERIALIZED (
        -- A record whose energy value differs from the stored minute is one second record: all its values are held.
        SELECT d.device, d.tag, d.domain, d.phase, d.channel, d.ts, d.val, d.period, d.span, d.bucket,
               d.rn, d.raw_tier,
               CASE WHEN x.ts IS NOT NULL AND d.action IN ('raw', 'merge', 'dup', 'copy')
                    THEN 'conflict' ELSE d.action END AS action
          FROM decided d
          -- Records with a conflicting energy value, usually none: a hash probe, not a sort of the batch.
          LEFT JOIN (
              SELECT DISTINCT c.device, c.channel, c.ts, COALESCE(c.period, -1) AS period, c.rn
                FROM decided c
               WHERE c.action = 'conflict' AND device_em.fn_em_keeps_minute_vals(c.tag)
          ) x
            ON x.device = d.device
           AND x.channel = d.channel
           AND x.ts = d.ts
           AND x.period = COALESCE(d.period, -1)
           AND x.rn = d.rn
    ),
    ins AS MATERIALIZED (
        INSERT INTO device_em.stats
            (device, tag, domain, phase, channel, ts, val, source, sample_period)
        SELECT d.device, d.tag, d.domain, d.phase, d.channel, d.ts, d.val, p_source, d.period
          FROM settled d
         WHERE d.action = 'raw'
         ORDER BY d.device, d.tag, d.domain, d.phase, d.channel, d.ts
        RETURNING device, tag, domain, phase, channel, ts
    ),
    blocks AS MATERIALIZED (
        -- Only the values the upsert stores: the unused outputs are then never computed.
        SELECT k.bucket, k.device, k.tag, k.domain, k.phase, k.channel,
               b.sum_val, b.sample_count, b.min_val, b.max_val, b.input_source, b.minute_mask, b.minute_vals
          FROM (
              SELECT d.bucket, d.device, d.tag, d.domain, d.phase, d.channel,
                     array_agg(d.ts) AS ts, array_agg(d.val) AS val,
                     array_agg(p_source) AS source, array_agg(d.period) AS period
                FROM settled d
               WHERE d.action = 'merge'
               GROUP BY 1, 2, 3, 4, 5, 6
          ) k
         CROSS JOIN LATERAL device_em.fn_rollup_bucket_values(
             k.ts, k.val, k.source, k.period, k.bucket, k.bucket + INTERVAL '15 min') b
    ),
    merged AS MATERIALIZED (
        INSERT INTO device_em.energy_15min
            (bucket, device, tag, domain, phase, channel,
             sum_val, sample_count, min_val, max_val, source_kind, source_expiry_id,
             minute_mask, minute_vals)
        SELECT bl.bucket, bl.device, bl.tag, bl.domain, bl.phase, bl.channel,
               bl.sum_val, bl.sample_count, bl.min_val, bl.max_val, bl.input_source,
               COALESCE((
                   SELECT max(x.id)
                     FROM device_em.stats_expiry x
                    WHERE x.range_start < bl.bucket + INTERVAL '15 min'
                      AND x.range_end > bl.bucket
               ), 0),
               bl.minute_mask,
               CASE WHEN device_em.fn_em_keeps_minute_vals(bl.tag) THEN bl.minute_vals END
          FROM blocks bl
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
    final AS MATERIALIZED (
        -- A block the locked-row check refused is held; the row-by-row look only runs when one was refused.
        SELECT d.*,
               CASE WHEN d.action = 'merge'
                         AND (SELECT count(*) FROM merged) < (SELECT count(*) FROM blocks)
                         AND NOT EXISTS (
                             SELECT 1 FROM merged m
                              WHERE m.bucket = d.bucket AND m.device = d.device AND m.tag = d.tag
                                AND m.domain = d.domain AND m.phase IS NOT DISTINCT FROM d.phase
                                AND m.channel IS NOT DISTINCT FROM d.channel)
                    THEN 'overlap' ELSE d.action END AS result
          FROM settled d
    ),
    held AS (
        INSERT INTO device_em.em_record_hold
            (device, channel, tag, domain, phase, ts, val, sample_period, source, pull_from, reason)
        SELECT f.device, f.channel, f.tag, f.domain, f.phase, f.ts, f.val, f.period, p_source,
               p.created, f.result
          FROM final f
          LEFT JOIN pulls p
            ON p.device = f.device
           AND p.channel = f.channel
         WHERE f.result NOT IN ('raw', 'merge', 'dup', 'copy')
         ORDER BY 1, 2, 6, 3
        ON CONFLICT DO NOTHING
        RETURNING 1
    ),
    recs AS (
        -- A record's time counts as recorded only when its energy value is counted.
        SELECT f.device, f.channel::INT AS channel, f.span,
               CASE WHEN bool_or(f.tag = 'total_act_energy')
                    THEN bool_or(f.tag = 'total_act_energy' AND f.result IN ('raw', 'merge', 'dup', 'copy'))
                    ELSE bool_and(f.result IN ('raw', 'merge', 'dup', 'copy')) END AS kept,
               CASE WHEN bool_or(f.tag = 'total_act_energy')
                    THEN bool_or(f.tag = 'total_act_energy' AND f.result IN ('raw', 'merge'))
                    ELSE bool_or(f.result IN ('raw', 'merge')) END AS written,
               bool_or(f.result NOT IN ('raw', 'merge', 'dup', 'copy', 'conflict')) AS held,
               bool_or(f.raw_tier) AS raw_tier,
               f.ts,
               bool_or(f.action = 'raw' AND f.tag = 'total_act_energy') AS raw_energy,
               max(f.period) FILTER (WHERE f.action = 'raw' AND f.tag = 'total_act_energy') AS raw_period
          FROM final f
         GROUP BY f.device, f.channel, f.ts, f.span
    ),
    added AS (
        SELECT r.device, r.channel,
               range_agg(r.span) FILTER (WHERE r.kept) AS span,
               range_agg(r.span) FILTER (WHERE r.kept AND r.written) AS written,
               range_agg(r.span) FILTER (WHERE NOT r.kept AND r.held) AS held,
               -- The newest raw energy record of each channel carries its period: one pass, no per-channel probe.
               max(r.ts) FILTER (WHERE r.raw_energy) AS np_ts,
               (array_agg(r.raw_period ORDER BY r.ts DESC) FILTER (WHERE r.raw_energy))[1] AS np_period
          FROM recs r
         GROUP BY 1, 2
    ),
    touched AS (
        SELECT f.device, f.channel::INT AS channel,
               range_agg(tstzrange(f.bucket, f.bucket + INTERVAL '15 min')) AS blocks
          FROM final f
         WHERE NOT f.raw_tier
         GROUP BY 1, 2
    ),
    cov AS (
        SELECT c.device, c.channel, c.created,
               c.recorded + COALESCE(a.span, '{}'::tstzmultirange) AS recorded,
               COALESCE(a.held, '{}'::tstzmultirange) AS held,
               COALESCE(a.written, '{}'::tstzmultirange) AS written,
               a.np_ts, a.np_period,
               -- Below the old watermark everything is covered, a gap or held; before it lies time never asked for.
               COALESCE(t.blocks, '{}'::tstzmultirange)
                   * tstzmultirange(tstzrange(to_timestamp(c.created), NULL))
                   + COALESCE(a.held, '{}'::tstzmultirange) AS touched
          FROM chan c
          LEFT JOIN added a
            ON a.device = c.device
           AND a.channel = c.channel
          LEFT JOIN touched t
            ON t.device = c.device
           AND t.channel = c.channel
    ),
    held_gaps AS (
        -- Held records and device gaps past each watermark, read for every channel in one pass, not once per channel.
        SELECT x.device, x.channel, range_agg(x.span) AS spans
          FROM (
              SELECT h.device, c.channel, device_em.fn_em_record_span(h.ts, h.sample_period) AS span
                FROM chan c
                JOIN device_em.em_record_hold h
                  ON h.device = c.device
                 AND h.channel = c.channel
                 AND h.reason <> 'conflict'
                 AND h.ts >= to_timestamp(c.created) - INTERVAL '1 hour'
              UNION ALL
              SELECT g.device, c.channel, tstzrange(g.gap_from, g.gap_to)
                FROM chan c
                JOIN device_em.em_device_gap g
                  ON g.device = c.device
                 AND g.channel = c.channel
                 AND g.gap_to > to_timestamp(c.created)
          ) x
         GROUP BY 1, 2
    ),
    mark AS MATERIALIZED (
        SELECT v.device, v.channel, v.created AS old_created, v.recorded, v.written, v.touched,
               v.np_ts, v.np_period,
               CASE WHEN v.created IS NULL THEN NULL
                    ELSE GREATEST(v.created, COALESCE((
                        SELECT floor(EXTRACT(EPOCH FROM upper(p)))::BIGINT
                          FROM unnest(v.recorded + v.held + COALESCE(o.spans, '{}'::tstzmultirange)) AS p
                         WHERE p @> to_timestamp(v.created)
                   ), v.created))
               END AS created
          FROM cov v
          LEFT JOIN held_gaps o
            ON o.device = v.device
           AND o.channel = v.channel
    ),
    rawb AS (
        SELECT i.device, i.channel::INT AS channel,
               range_agg(tstzrange(time_bucket(INTERVAL '15 min', i.ts),
                                   time_bucket(INTERVAL '15 min', i.ts) + INTERVAL '15 min')) AS b
          FROM ins i
         GROUP BY 1, 2
    ),
    upd AS (
        -- Coverage is kept whole: it is what stops a re-pull from merging a minute twice.
        UPDATE device_em.sync s
           SET recorded = m.recorded,
               created = m.created,
               period = CASE WHEN m.np_ts >= COALESCE(s.period_at, '-infinity') THEN m.np_period ELSE s.period END,
               period_at = CASE WHEN m.np_ts >= COALESCE(s.period_at, '-infinity') THEN m.np_ts ELSE s.period_at END
          FROM mark m
         WHERE s.device = m.device
           AND s.channel = m.channel
           AND (s.recorded IS DISTINCT FROM m.recorded
                OR s.created IS DISTINCT FROM m.created
                OR m.np_ts >= COALESCE(s.period_at, '-infinity'))
        RETURNING 1
    )
    SELECT (SELECT count(*) FROM final f WHERE f.result IN ('raw', 'merge')),
           array_agg(m.created ORDER BY m.device, m.channel),
           array_agg(m.written ORDER BY m.device, m.channel),
           array_agg(m.touched ORDER BY m.device, m.channel),
           array_agg(rb.b ORDER BY m.device, m.channel)
      INTO v_count, v_new_created, v_written, v_touched, v_rawb
      FROM mark m
      LEFT JOIN rawb rb
        ON rb.device = m.device
       AND rb.channel = m.channel
     CROSS JOIN (SELECT count(*) FROM held) ensure_held_exec
     CROSS JOIN (SELECT count(*) FROM upd) ensure_upd_exec;
    END IF;
    END IF;

    -- A missing range closes only for minutes this transaction wrote.
    WITH w AS (
        SELECT x.device, x.channel, x.written
          FROM unnest(v_dev, v_ch, v_written) AS x(device, channel, written)
         WHERE NOT isempty(x.written)
    ),
    closed AS (
        UPDATE device_em.em_incomplete_range r
           SET resolved_at = now()
          FROM w
         WHERE r.device = w.device
           AND r.channel = w.channel
           AND r.kind = 'missing_records'
           AND r.resolved_at IS NULL
           AND tstzmultirange(tstzrange(r.range_from, r.range_to)) && w.written
        RETURNING r.device, r.channel, r.tag, r.range_from, r.range_to, r.reason, w.written
    )
    INSERT INTO device_em.em_incomplete_range
        (device, channel, kind, tag, range_from, range_to, reason)
    SELECT c.device, c.channel, 'missing_records', c.tag, lower(p), upper(p), c.reason
      FROM closed c
     CROSS JOIN LATERAL unnest(tstzmultirange(tstzrange(c.range_from, c.range_to)) - c.written) AS p
     ORDER BY 1, 2, 5
    ON CONFLICT DO NOTHING;

    -- Old time a write touched but did not record reads missing until a record fills it.
    INSERT INTO device_em.em_incomplete_range
        (device, channel, kind, tag, range_from, range_to)
    SELECT t.device, t.channel, 'missing_records', 'total_act_energy', lower(p), upper(p)
      FROM unnest(v_dev, v_ch, v_touched) AS t(device, channel, touched)
      JOIN device_em.sync s
        ON s.device = t.device
       AND s.channel = t.channel
     CROSS JOIN LATERAL unnest(
             t.touched - s.recorded
             - COALESCE((
                   SELECT range_agg(tstzrange(g.gap_from, g.gap_to))
                     FROM device_em.em_device_gap g
                    WHERE g.device = t.device AND g.channel = t.channel
                      AND g.gap_to > lower(t.touched) AND g.gap_from < upper(t.touched)
               ), '{}'::tstzmultirange)
             - COALESCE((
                   SELECT range_agg(tstzrange(r.range_from, r.range_to))
                     FROM device_em.em_incomplete_range r
                    WHERE r.device = t.device AND r.channel = t.channel
                      AND r.kind = 'missing_records' AND r.resolved_at IS NULL
                      AND r.range_to > lower(t.touched) AND r.range_from < upper(t.touched)
               ), '{}'::tstzmultirange)
         ) AS p
     WHERE NOT isempty(t.touched)
     ORDER BY 1, 2, 5
    ON CONFLICT DO NOTHING;

    -- Blocks the watermark closed, and closed blocks that got raw minutes now, are built once from raw.
    -- A channel closed at or past its new watermark block with no raw written has nothing to build or move.
    IF EXISTS (
        SELECT 1
          FROM unnest(v_closed, v_new_created, v_rawb) AS x(closed, created, rawb)
         WHERE x.closed IS NULL
            OR NOT COALESCE(isempty(x.rawb), TRUE)
            OR time_bucket(INTERVAL '15 min', to_timestamp(x.created)) > x.closed
    ) THEN
        PERFORM device_em.fn_em_close_blocks_v7(
            v_dev, v_ch,
            ARRAY(SELECT COALESCE(x.closed, time_bucket(INTERVAL '15 min', to_timestamp(x.old_created)))
                    FROM unnest(v_closed, v_created) WITH ORDINALITY AS x(closed, old_created, i) ORDER BY x.i),
            ARRAY(SELECT time_bucket(INTERVAL '15 min', to_timestamp(x.created))
                    FROM unnest(v_new_created) WITH ORDINALITY AS x(created, i) ORDER BY x.i),
            v_rawb, v_fold_before);
    END IF;

    -- A pulled channel's staged writes are built once its bookmark has left their UTC day; live writes leave
    -- them to the next pull or the sweep job.
    PERFORM device_em.fn_em_history_stage_build(
        array_agg(x.device), array_agg(x.channel),
        array_agg(COALESCE(time_bucket(INTERVAL '1 day', to_timestamp(x.created)), '-infinity')))
       FROM unnest(v_dev, v_ch, v_new_created) AS x(device, channel, created)
      WHERE (x.device, x.channel) IN (SELECT u.device, u.channel FROM unnest(p_sync_device, p_sync_channel) AS u(device, channel));
    RETURN v_count;
END;
$$;

--------------DOWN
-- Clean history already proves whole minutes; staging only needs one time range per channel.
SET search_path TO device_em, public;

CREATE OR REPLACE FUNCTION device_em.fn_append_stats_synced_batch_v7(
    p_device           INT[],
    p_tag              VARCHAR(30)[],
    p_domain           VARCHAR(16)[],
    p_phase            VARCHAR(1)[],
    p_channel          SMALLINT[],
    p_ts               BIGINT[],
    p_val              REAL[],
    p_source           VARCHAR(16),
    p_sync_device      INT[],
    p_sync_created     BIGINT[],
    p_sync_channel     INT[],
    p_period           INT[],
    p_gap_device       INT[],
    p_gap_channel      INT[],
    p_gap_from         BIGINT[],
    p_gap_to           BIGINT[],
    p_close_grace_ms   INT,
    p_late_debounce_ms INT
)
RETURNS BIGINT
LANGUAGE plpgsql
-- A merged block can sit in a compressed energy_15min chunk.
SET timescaledb.max_tuples_decompressed_per_dml_transaction TO '0'
SET fm.energy_writer TO 'app'
-- At the 4 MB server default the per-block sorts of a history batch spill to temporary files.
SET work_mem TO '32MB'
AS $$
DECLARE
    v_horizon     TIMESTAMPTZ := device_em.fn_stats_retention_horizon();
    -- Cut on a block edge, so no block is part raw and part merged.
    v_fold_before TIMESTAMPTZ := time_bucket(INTERVAL '15 min', v_horizon);
    v_want_device INT[];
    v_want_chan   INT[];
    v_dev         INT[];
    v_ch          INT[];
    v_created     BIGINT[];
    v_rec         tstzmultirange[];
    v_per         INT[];
    v_closed      TIMESTAMPTZ[];
    v_rawb        tstzmultirange[];
    v_fast        BOOLEAN;
    v_new_created BIGINT[];
    v_written     tstzmultirange[];
    v_touched     tstzmultirange[];
    v_count       BIGINT;
    v_old_lo      TIMESTAMPTZ;
    v_old_hi      TIMESTAMPTZ;
    v_old_dev     INT[];
    v_clean       BOOLEAN;
BEGIN
    -- Retention waits for this writer, as it waits for the rollup worker.
    LOCK TABLE ONLY device_em.stats IN ROW EXCLUSIVE MODE;
    IF p_period IS NOT NULL AND (
        cardinality(p_period) <> cardinality(p_ts)
        OR EXISTS (SELECT 1 FROM unnest(p_period) p WHERE p <= 0)
    ) THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'EM_SYNC_PERIOD_INVALID';
    END IF;
    IF cardinality(p_gap_device) IS DISTINCT FROM cardinality(p_gap_channel)
       OR cardinality(p_gap_device) IS DISTINCT FROM cardinality(p_gap_from)
       OR cardinality(p_gap_device) IS DISTINCT FROM cardinality(p_gap_to)
       OR EXISTS (
           SELECT 1 FROM unnest(p_gap_from, p_gap_to) AS g(gap_from, gap_to)
            WHERE g.gap_to <= g.gap_from
       ) THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'EM_SYNC_GAP_INVALID';
    END IF;
    IF p_close_grace_ms IS NULL OR p_close_grace_ms < 0
       OR p_late_debounce_ms IS NULL OR p_late_debounce_ms < 0 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'EM_ROLLUP_TIMING_INVALID';
    END IF;
    -- Coverage is per channel; a record without one has no row to lock.
    IF EXISTS (SELECT 1 FROM unnest(p_device, p_channel) AS u(device, channel)
                WHERE u.device IS NULL OR u.channel IS NULL)
       OR EXISTS (SELECT 1 FROM unnest(p_sync_device, p_sync_channel) AS u(device, channel)
                   WHERE u.device IS NULL OR u.channel IS NULL)
       OR EXISTS (SELECT 1 FROM unnest(p_gap_device, p_gap_channel) AS u(device, channel)
                   WHERE u.device IS NULL OR u.channel IS NULL) THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'EM_SYNC_CHANNEL_INVALID';
    END IF;

    -- The batch's channels, locked in one order so writers never wait in a cycle.
    SELECT array_agg(k.device ORDER BY k.device, k.channel),
           array_agg(k.channel ORDER BY k.device, k.channel)
      INTO v_want_device, v_want_chan
      FROM (
          SELECT u.device, u.channel::INT AS channel
            FROM unnest(p_device, p_channel) AS u(device, channel)
          UNION
          SELECT u.device, u.channel
            FROM unnest(p_sync_device, p_sync_channel) AS u(device, channel)
          UNION
          SELECT u.device, u.channel
            FROM unnest(p_gap_device, p_gap_channel) AS u(device, channel)
      ) k;
    IF v_want_device IS NULL THEN
        RETURN 0;
    END IF;
    -- A row deleted between the insert and the lock (hardware replaced) is inserted again.
    LOOP
        INSERT INTO device_em.sync (device, channel, created)
        SELECT k.device, k.channel, NULL
          FROM unnest(v_want_device, v_want_chan) AS k(device, channel)
         ORDER BY 1, 2
        ON CONFLICT (device, channel) DO NOTHING;
        SELECT array_agg(l.device ORDER BY l.device, l.channel),
               array_agg(l.channel ORDER BY l.device, l.channel),
               array_agg(l.created ORDER BY l.device, l.channel),
               array_agg(l.recorded ORDER BY l.device, l.channel),
               array_agg(l.period ORDER BY l.device, l.channel),
               array_agg(l.closed_to ORDER BY l.device, l.channel)
          INTO v_dev, v_ch, v_created, v_rec, v_per, v_closed
          FROM (
              SELECT s.device, s.channel, s.created, s.recorded, s.period, s.closed_to
                FROM device_em.sync s
                JOIN unnest(v_want_device, v_want_chan) AS k(device, channel)
                  ON s.device = k.device
                 AND s.channel = k.channel
               ORDER BY s.device, s.channel
                 FOR UPDATE OF s
          ) l;
        EXIT WHEN cardinality(v_dev) = cardinality(v_want_device);
    END LOOP;
    FOR i IN 1 .. cardinality(v_dev) LOOP
        IF v_rec[i] IS NULL THEN
            v_rec[i] := device_em.fn_em_stats_coverage(
                v_dev[i], v_ch[i],
                device_em.fn_em_coverage_floor(v_created[i], v_horizon));
        END IF;
    END LOOP;

    -- Device gaps: time the meter says it has no record for.
    INSERT INTO device_em.em_device_gap (device, channel, gap_from, gap_to)
    SELECT g.device, g.channel, to_timestamp(g.gap_from), to_timestamp(max(g.gap_to))
      FROM unnest(p_gap_device, p_gap_channel, p_gap_from, p_gap_to)
           AS g(device, channel, gap_from, gap_to)
     GROUP BY g.device, g.channel, g.gap_from
     ORDER BY 1, 2, 3
    ON CONFLICT (device, channel, gap_from)
    DO UPDATE SET gap_to = GREATEST(device_em.em_device_gap.gap_to, EXCLUDED.gap_to);

    -- Constant bounds, so the stored blocks are read in one pass whose chunks are excluded once, not once per block.
    -- Every row's device is a locked channel's device: a device with no old row only widens the read, never a match.
    SELECT time_bucket(INTERVAL '15 min', to_timestamp(min(u.ts))),
           time_bucket(INTERVAL '15 min', to_timestamp(max(u.ts))),
           (SELECT array_agg(DISTINCT d) FROM unnest(v_dev) AS d)
      INTO v_old_lo, v_old_hi, v_old_dev
      FROM unnest(p_ts) AS u(ts)
     WHERE to_timestamp(u.ts) < v_fold_before;

    -- A record before the fold edge is never raw tier: the coverage test below would only confirm that.
    IF v_old_lo IS NOT NULL THEN
        v_fast := FALSE;
    ELSE
    -- Records that meet no stored time and no merged block: one coverage test per channel, never per row.
    SELECT COALESCE(bool_and(t.raw_tier AND NOT (c.recorded && t.spans)), TRUE)
      INTO v_fast
      FROM (
          SELECT u.device, u.channel,
                 bool_and(COALESCE(to_timestamp(u.ts) >= v_fold_before, TRUE)) AS raw_tier,
                 range_agg(tstzrange(to_timestamp(u.ts),
                                     to_timestamp(u.ts) + make_interval(secs => GREATEST(COALESCE(u.period, 60), 60)))) AS spans
            FROM unnest(p_device, p_channel, p_ts, p_period) AS u(device, channel, ts, period)
           GROUP BY 1, 2
      ) t
      JOIN unnest(v_dev, v_ch, v_rec) AS c(device, channel, recorded)
        ON c.device = t.device
       AND c.channel = t.channel;
    END IF;

    IF v_fast THEN
    -- New time only: nothing is stored there, so only the batch itself can repeat or overlap.
    WITH chan AS (
        SELECT c.device, c.channel, c.created, c.recorded
          FROM unnest(v_dev, v_ch, v_created, v_rec)
               AS c(device, channel, created, recorded)
    ),
    pulls AS (
        SELECT u.device, u.channel, max(u.created) AS created
          FROM unnest(p_sync_device, p_sync_channel, p_sync_created) AS u(device, channel, created)
         GROUP BY 1, 2
    ),
    batch AS (
        SELECT u.device, u.tag, u.domain, u.phase, u.channel,
               u._ts, to_timestamp(u._ts) AS ts, u.val, u.period,
               device_em.fn_em_record_span(to_timestamp(u._ts), u.period) AS span,
               time_bucket(INTERVAL '15 min', to_timestamp(u._ts)) AS bucket,
               device_em.fn_em_minute_bits(to_timestamp(u._ts), u.period,
                                           time_bucket(INTERVAL '15 min', to_timestamp(u._ts))) AS bits,
               CASE WHEN u.val IS NULL OR u.val IN ('NaN'::real, 'Infinity'::real, '-Infinity'::real)
                        THEN 'not_finite'
                    WHEN u.period IS NULL OR u.period % 60 <> 0
                         OR EXTRACT(EPOCH FROM to_timestamp(u._ts)
                                    - time_bucket(INTERVAL '15 min', to_timestamp(u._ts)))::BIGINT % 60 <> 0
                         OR to_timestamp(u._ts) + make_interval(secs => u.period)
                            > time_bucket(INTERVAL '15 min', to_timestamp(u._ts)) + INTERVAL '15 min'
                        THEN 'unaligned'
               END AS bad,
               row_number() OVER w AS rn,
               u.val IS NOT DISTINCT FROM first_value(u.val) OVER w
               AND u.period IS NOT DISTINCT FROM first_value(u.period) OVER w AS same,
               dense_rank() OVER (ORDER BY u.device, u.tag, u.domain, u.phase, u.channel,
                                  time_bucket(INTERVAL '15 min', to_timestamp(u._ts))) AS key_id
          FROM unnest(p_device, p_tag, p_domain, p_phase, p_channel, p_ts, p_val, p_period)
               AS u(device, tag, domain, phase, channel, _ts, val, period)
        WINDOW w AS (PARTITION BY u.device, u.tag, u.domain, u.phase, u.channel,
                                  time_bucket(INTERVAL '15 min', to_timestamp(u._ts)), u._ts
                     ORDER BY u.val, u.period)
    ),
    ranked AS (
        -- The same order as the batch window, so one sort serves both.
        SELECT b.*,
               CASE WHEN b.rn > 1 AND b.same THEN 'copy' WHEN b.bad IS NOT NULL THEN b.bad ELSE 'new' END AS pre,
               COALESCE(bit_or(CASE WHEN NOT (b.rn > 1 AND b.same) AND b.bad IS NULL THEN b.bits END) OVER (
                   PARTITION BY b.device, b.tag, b.domain, b.phase, b.channel, b.bucket
                   ORDER BY b._ts, b.val, b.period, b.rn ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS earlier_all,
               bool_or(NOT (b.rn > 1 AND b.same) AND b.bad IS NULL AND b.period > 60) OVER (
                   PARTITION BY b.device, b.tag, b.domain, b.phase, b.channel, b.bucket) AS multi,
               row_number() OVER (
                   PARTITION BY b.device, b.tag, b.domain, b.phase, b.channel, b.bucket
                   ORDER BY b._ts, b.val, b.period, b.rn) AS pos
          FROM batch b
    ),
    accepted AS (
        -- Blocks with a record longer than a minute, usually none: only records accepted before block later minutes.
        SELECT a.key_id, f.pos, f.before
          FROM (
              SELECT r.key_id, array_agg(r.bits ORDER BY r.pos) AS bits, array_agg(r.pre = 'new' ORDER BY r.pos) AS cand
                FROM ranked r
               WHERE r.multi
               GROUP BY r.key_id
          ) a
         CROSS JOIN LATERAL unnest(device_em.fn_em_accepted_before(a.bits, a.cand)) WITH ORDINALITY AS f(before, pos)
    ),
    greedy AS (
        -- With one-minute records alone, every earlier candidate is an accepted one.
        SELECT r.*, CASE WHEN r.multi THEN COALESCE(x.before, 0) ELSE r.earlier_all END AS earlier
          FROM ranked r
          LEFT JOIN accepted x
            ON x.key_id = r.key_id
           AND x.pos = r.pos
    ),
    decided AS MATERIALIZED (
        SELECT r.*,
               CASE WHEN r.pre <> 'new' THEN r.pre
                    WHEN r.earlier & r.bits <> 0 THEN
                        CASE WHEN r.rn > 1 AND r.earlier & r.bits = r.bits THEN 'conflict' ELSE 'overlap' END
                    ELSE 'raw'
               END AS action
          FROM greedy r
    ),
    settled AS MATERIALIZED (
        SELECT d.device, d.tag, d.domain, d.phase, d.channel, d.ts, d.val, d.period, d.span, d.bucket, d.rn,
               CASE WHEN x.ts IS NOT NULL AND d.action IN ('raw', 'dup', 'copy')
                    THEN 'conflict' ELSE d.action END AS action
          FROM decided d
          LEFT JOIN (
              SELECT DISTINCT c.device, c.channel, c.ts, COALESCE(c.period, -1) AS period, c.rn
                FROM decided c
               WHERE c.action = 'conflict' AND device_em.fn_em_keeps_minute_vals(c.tag)
          ) x
            ON x.device = d.device
           AND x.channel = d.channel
           AND x.ts = d.ts
           AND x.period = COALESCE(d.period, -1)
           AND x.rn = d.rn
    ),
    ins AS MATERIALIZED (
        INSERT INTO device_em.stats
            (device, tag, domain, phase, channel, ts, val, source, sample_period)
        SELECT d.device, d.tag, d.domain, d.phase, d.channel, d.ts, d.val, p_source, d.period
          FROM settled d
         WHERE d.action = 'raw'
         ORDER BY d.device, d.tag, d.domain, d.phase, d.channel, d.ts
        RETURNING device, tag, domain, phase, channel, ts
    ),
    held AS (
        INSERT INTO device_em.em_record_hold
            (device, channel, tag, domain, phase, ts, val, sample_period, source, pull_from, reason)
        SELECT f.device, f.channel, f.tag, f.domain, f.phase, f.ts, f.val, f.period, p_source,
               p.created, f.action
          FROM settled f
          LEFT JOIN pulls p
            ON p.device = f.device
           AND p.channel = f.channel
         WHERE f.action NOT IN ('raw', 'dup', 'copy')
         ORDER BY 1, 2, 6, 3
        ON CONFLICT DO NOTHING
        RETURNING 1
    ),
    recs AS (
        SELECT f.device, f.channel::INT AS channel, f.span,
               CASE WHEN bool_or(f.tag = 'total_act_energy')
                    THEN bool_or(f.tag = 'total_act_energy' AND f.action IN ('raw', 'dup', 'copy'))
                    ELSE bool_and(f.action IN ('raw', 'dup', 'copy')) END AS kept,
               CASE WHEN bool_or(f.tag = 'total_act_energy')
                    THEN bool_or(f.tag = 'total_act_energy' AND f.action = 'raw')
                    ELSE bool_or(f.action = 'raw') END AS written,
               bool_or(f.action NOT IN ('raw', 'dup', 'copy', 'conflict')) AS held,
               f.ts,
               bool_or(f.action = 'raw' AND f.tag = 'total_act_energy') AS raw_energy,
               max(f.period) FILTER (WHERE f.action = 'raw' AND f.tag = 'total_act_energy') AS raw_period
          FROM settled f
         GROUP BY f.device, f.channel, f.ts, f.span
    ),
    added AS (
        SELECT r.device, r.channel,
               range_agg(r.span) FILTER (WHERE r.kept) AS span,
               range_agg(r.span) FILTER (WHERE r.kept AND r.written) AS written,
               range_agg(r.span) FILTER (WHERE NOT r.kept AND r.held) AS held,
               -- The newest raw energy record of each channel carries its period: one pass, no per-channel probe.
               max(r.ts) FILTER (WHERE r.raw_energy) AS np_ts,
               (array_agg(r.raw_period ORDER BY r.ts DESC) FILTER (WHERE r.raw_energy))[1] AS np_period
          FROM recs r
         GROUP BY 1, 2
    ),
    cov AS (
        SELECT c.device, c.channel, c.created,
               c.recorded + COALESCE(a.span, '{}'::tstzmultirange) AS recorded,
               COALESCE(a.held, '{}'::tstzmultirange) AS held,
               COALESCE(a.written, '{}'::tstzmultirange) AS written,
               a.np_ts, a.np_period,
               COALESCE(a.held, '{}'::tstzmultirange) AS touched
          FROM chan c
          LEFT JOIN added a
            ON a.device = c.device
           AND a.channel = c.channel
    ),
    held_gaps AS (
        -- Held records and device gaps past each watermark, read for every channel in one pass, not once per channel.
        SELECT x.device, x.channel, range_agg(x.span) AS spans
          FROM (
              SELECT h.device, c.channel, device_em.fn_em_record_span(h.ts, h.sample_period) AS span
                FROM chan c
                JOIN device_em.em_record_hold h
                  ON h.device = c.device
                 AND h.channel = c.channel
                 AND h.reason <> 'conflict'
                 AND h.ts >= to_timestamp(c.created) - INTERVAL '1 hour'
              UNION ALL
              SELECT g.device, c.channel, tstzrange(g.gap_from, g.gap_to)
                FROM chan c
                JOIN device_em.em_device_gap g
                  ON g.device = c.device
                 AND g.channel = c.channel
                 AND g.gap_to > to_timestamp(c.created)
          ) x
         GROUP BY 1, 2
    ),
    mark AS MATERIALIZED (
        SELECT v.device, v.channel, v.created AS old_created, v.recorded, v.written, v.touched,
               v.np_ts, v.np_period,
               CASE WHEN v.created IS NULL THEN NULL
                    ELSE GREATEST(v.created, COALESCE((
                        SELECT floor(EXTRACT(EPOCH FROM upper(p)))::BIGINT
                          FROM unnest(v.recorded + v.held + COALESCE(o.spans, '{}'::tstzmultirange)) AS p
                         WHERE p @> to_timestamp(v.created)
                   ), v.created))
               END AS created
          FROM cov v
          LEFT JOIN held_gaps o
            ON o.device = v.device
           AND o.channel = v.channel
    ),
    rawb AS (
        SELECT i.device, i.channel::INT AS channel,
               range_agg(tstzrange(time_bucket(INTERVAL '15 min', i.ts),
                                   time_bucket(INTERVAL '15 min', i.ts) + INTERVAL '15 min')) AS b
          FROM ins i
         GROUP BY 1, 2
    ),
    upd AS (
        UPDATE device_em.sync s
           SET recorded = m.recorded,
               created = m.created,
               period = CASE WHEN m.np_ts >= COALESCE(s.period_at, '-infinity') THEN m.np_period ELSE s.period END,
               period_at = CASE WHEN m.np_ts >= COALESCE(s.period_at, '-infinity') THEN m.np_ts ELSE s.period_at END
          FROM mark m
         WHERE s.device = m.device
           AND s.channel = m.channel
           AND (s.recorded IS DISTINCT FROM m.recorded
                OR s.created IS DISTINCT FROM m.created
                OR m.np_ts >= COALESCE(s.period_at, '-infinity'))
        RETURNING 1
    )
    SELECT (SELECT count(*) FROM settled f WHERE f.action = 'raw'),
           array_agg(m.created ORDER BY m.device, m.channel),
           array_agg(m.written ORDER BY m.device, m.channel),
           array_agg(m.touched ORDER BY m.device, m.channel),
           array_agg(rb.b ORDER BY m.device, m.channel)
      INTO v_count, v_new_created, v_written, v_touched, v_rawb
      FROM mark m
      LEFT JOIN rawb rb
        ON rb.device = m.device
       AND rb.channel = m.channel
     CROSS JOIN (SELECT count(*) FROM held) ensure_held_exec
     CROSS JOIN (SELECT count(*) FROM upd) ensure_upd_exec;

    ELSE
    -- Every reading is whole old minutes, once each, in a block that is not queued and has none of them yet:
    -- the judging below would merge every one, so it is skipped. Any other batch is judged.
    WITH k AS MATERIALIZED (
        SELECT x.device, x.tag, x.domain, x.phase, x.channel, to_timestamp(x.b0) AS bucket,
               -- fn_em_minute_bits in whole seconds: the record's minutes from its offset in the block.
               bit_or((1 << (GREATEST(x.off / 60, LEAST(14, (x.off + COALESCE(x.period, 0) + 59) / 60 - 1)) + 1)::INT)
                      - (1 << (x.off / 60)::INT)) AS bits,
               count(*) AS readings,
               min(x.ts) AS lo,
               max(x.ts + x.period) AS hi,
               bool_and(COALESCE(to_timestamp(x.ts) < v_fold_before AND x.period = 60 AND x.ts % 60 = 0
                                 AND x.val NOT IN ('NaN'::real, 'Infinity'::real, '-Infinity'::real),
                                 FALSE)) AS clean
          FROM (
              -- The 15-minute block and the offset in it as integers: time_bucket's floor on epoch seconds.
              SELECT u.*, u.ts - (u.ts % 900 + 900) % 900 AS b0, (u.ts % 900 + 900) % 900 AS off
                FROM unnest(p_device, p_tag, p_domain, p_phase, p_channel, p_ts, p_val, p_period)
                     AS u(device, tag, domain, phase, channel, ts, val, period)
          ) x
         GROUP BY x.device, x.tag, x.domain, x.phase, x.channel, x.b0
    ),
    dirty AS MATERIALIZED (
        SELECT r.bucket, r.device, r.tag, r.domain, r.phase, r.channel
          FROM device_em.rollup_dirty r
         WHERE r.bucket BETWEEN v_old_lo AND v_old_hi
           AND r.device = ANY(v_old_dev)
           AND r.blocked_at IS NULL
           AND r.abandoned_at IS NULL
    ),
    stored AS MATERIALIZED (
        SELECT e.bucket, e.device, e.tag, e.domain, e.phase, e.channel, e.source_kind, e.minute_mask
          FROM device_em.energy_15min e
         WHERE e.bucket BETWEEN v_old_lo AND v_old_hi
           AND e.device = ANY(v_old_dev)
    )
    -- The stored blocks are read only when the readings alone pass.
    -- Whole minutes of one block each set their own minute bit: as many bits as readings means no minute twice.
    SELECT bool_and(k.clean AND bit_count(k.bits::BIT(15)) = k.readings)
           AND NOT EXISTS (
               SELECT 1
                 FROM k
                 JOIN dirty q
                   ON q.bucket = k.bucket AND q.device = k.device AND q.tag = k.tag AND q.domain = k.domain
                  AND q.phase IS NOT DISTINCT FROM k.phase
                  AND q.channel IS NOT DISTINCT FROM k.channel)
           AND NOT EXISTS (
               SELECT 1
                 FROM k
                 JOIN stored e
                   ON e.bucket = k.bucket AND e.device = k.device AND e.tag = k.tag AND e.domain = k.domain
                  AND e.phase IS NOT DISTINCT FROM k.phase
                  AND e.channel IS NOT DISTINCT FROM k.channel
                WHERE NOT COALESCE(e.source_kind = 'em_sync' AND e.minute_mask & k.bits = 0, FALSE))
           -- A staged write meets these times (a re-pull): it is built first and the batch judged.
           AND NOT EXISTS (
               SELECT 1
                 FROM (SELECT k.device, k.channel, min(k.lo) AS lo, max(k.hi) AS hi FROM k GROUP BY 1, 2) c
                 JOIN device_em.em_history_stage s
                   ON s.device = c.device
                  AND s.channel = c.channel
                  AND s.span && tstzrange(to_timestamp(c.lo), to_timestamp(c.hi)))
      INTO v_clean
      FROM k;

    IF v_clean THEN
    WITH chan AS (
        SELECT c.device, c.channel, c.created, c.recorded
          FROM unnest(v_dev, v_ch, v_created, v_rec)
               AS c(device, channel, created, recorded)
    ),
    pulls AS (
        SELECT u.device, u.channel, max(u.created) AS created
          FROM unnest(p_sync_device, p_sync_channel, p_sync_created) AS u(device, channel, created)
         GROUP BY 1, 2
    ),
    settled AS MATERIALIZED (
        SELECT u.device, u.tag, u.domain, u.phase, u.channel, u._ts, u.val, u.period
          FROM unnest(p_device, p_tag, p_domain, p_phase, p_channel, p_ts, p_val, p_period)
               AS u(device, tag, domain, phase, channel, _ts, val, period)
    ),
    staged AS (
        -- One row per channel: its blocks are built from these inputs once the channel's pull leaves their day.
        INSERT INTO device_em.em_history_stage
            (device, channel, span, source, expiry_id, pull_from, tag, domain, phase, ts, val, period)
        SELECT d.device, d.channel,
               -- The clean check proved every row is a whole minute, so only channel bounds need timestamps.
               tstzrange(to_timestamp(min(d._ts)), to_timestamp(max(d._ts)) + make_interval(secs => 60)), p_source,
               (SELECT COALESCE(max(x.id), 0) FROM device_em.stats_expiry x), p.created,
               array_agg(d.tag), array_agg(d.domain), array_agg(d.phase),
               array_agg(d._ts), array_agg(d.val), array_agg(d.period)
          FROM settled d
          LEFT JOIN pulls p
            ON p.device = d.device
           AND p.channel = d.channel
         GROUP BY d.device, d.channel, p.created
        RETURNING 1
    ),
    recs AS (
        -- Every reading here is merged, so each record's time is kept and written and none is held:
        -- one row per record, its tags folded, is all the coverage needs.
        SELECT DISTINCT d.device, d.channel::INT AS channel, d._ts, d.period
          FROM settled d
    ),
    added AS (
        SELECT r.device, r.channel,
               range_agg(device_em.fn_em_record_span(to_timestamp(r._ts), r.period)) AS span,
               range_agg(tstzrange(time_bucket(INTERVAL '15 min', to_timestamp(r._ts)),
                                   time_bucket(INTERVAL '15 min', to_timestamp(r._ts)) + INTERVAL '15 min')) AS blocks
          FROM recs r
         GROUP BY 1, 2
    ),
    cov AS (
        SELECT c.device, c.channel, c.created,
               c.recorded + COALESCE(a.span, '{}'::tstzmultirange) AS recorded,
               '{}'::tstzmultirange AS held,
               COALESCE(a.span, '{}'::tstzmultirange) AS written,
               -- Below the old watermark everything is covered, a gap or held; before it lies time never asked for.
               COALESCE(a.blocks, '{}'::tstzmultirange)
                   * tstzmultirange(tstzrange(to_timestamp(c.created), NULL)) AS touched
          FROM chan c
          LEFT JOIN added a
            ON a.device = c.device
           AND a.channel = c.channel
    ),
    held_gaps AS (
        -- Held records and device gaps past each watermark, read for every channel in one pass, not once per channel.
        SELECT x.device, x.channel, range_agg(x.span) AS spans
          FROM (
              SELECT h.device, c.channel, device_em.fn_em_record_span(h.ts, h.sample_period) AS span
                FROM chan c
                JOIN device_em.em_record_hold h
                  ON h.device = c.device
                 AND h.channel = c.channel
                 AND h.reason <> 'conflict'
                 AND h.ts >= to_timestamp(c.created) - INTERVAL '1 hour'
              UNION ALL
              SELECT g.device, c.channel, tstzrange(g.gap_from, g.gap_to)
                FROM chan c
                JOIN device_em.em_device_gap g
                  ON g.device = c.device
                 AND g.channel = c.channel
                 AND g.gap_to > to_timestamp(c.created)
          ) x
         GROUP BY 1, 2
    ),
    mark AS MATERIALIZED (
        SELECT v.device, v.channel, v.created AS old_created, v.recorded, v.written, v.touched,
               CASE WHEN v.created IS NULL THEN NULL
                    ELSE GREATEST(v.created, COALESCE((
                        SELECT floor(EXTRACT(EPOCH FROM upper(p)))::BIGINT
                          FROM unnest(v.recorded + v.held + COALESCE(o.spans, '{}'::tstzmultirange)) AS p
                         WHERE p @> to_timestamp(v.created)
                   ), v.created))
               END AS created
          FROM cov v
          LEFT JOIN held_gaps o
            ON o.device = v.device
           AND o.channel = v.channel
    ),
    upd AS (
        -- No raw energy record is written here, so the stored period stays as it is.
        UPDATE device_em.sync s
           SET recorded = m.recorded,
               created = m.created
          FROM mark m
         WHERE s.device = m.device
           AND s.channel = m.channel
           AND (s.recorded IS DISTINCT FROM m.recorded
                OR s.created IS DISTINCT FROM m.created)
        RETURNING 1
    )
    SELECT (SELECT count(*) FROM settled),
           array_agg(m.created ORDER BY m.device, m.channel),
           array_agg(m.written ORDER BY m.device, m.channel),
           array_agg(m.touched ORDER BY m.device, m.channel),
           -- Nothing raw was written: one empty entry per channel, as the judged path leaves it.
           array_agg(NULL::tstzmultirange ORDER BY m.device, m.channel)
      INTO v_count, v_new_created, v_written, v_touched, v_rawb
      FROM mark m
     CROSS JOIN (SELECT count(*) FROM staged) ensure_staged_exec
     CROSS JOIN (SELECT count(*) FROM upd) ensure_upd_exec;

    ELSE
    -- The judged path reads stored blocks, so the pulled channels' staged writes are built first, in write order.
    -- A live write never builds them; a live minute in old time, rare, merges first and the staged write it meets is held.
    PERFORM device_em.fn_em_history_stage_build(
        array_agg(x.device), array_agg(x.channel), array_agg('infinity'::TIMESTAMPTZ))
       FROM (SELECT DISTINCT u.device, u.channel FROM unnest(p_sync_device, p_sync_channel) AS u(device, channel)) x;
    WITH chan AS (
        -- The stored period; the raw lookup only for a channel that has none yet.
        SELECT c.device, c.channel, c.created, c.recorded,
               COALESCE(c.period, device_em.fn_em_channel_period(c.device, c.channel)) AS period
          FROM unnest(v_dev, v_ch, v_created, v_rec, v_per)
               AS c(device, channel, created, recorded, period)
    ),
    pulls AS (
        SELECT u.device, u.channel, max(u.created) AS created
          FROM unnest(p_sync_device, p_sync_channel, p_sync_created) AS u(device, channel, created)
         GROUP BY 1, 2
    ),
    batch AS MATERIALIZED (
        SELECT u.device, u.tag, u.domain, u.phase, u.channel,
               to_timestamp(u._ts) AS ts, u.val, u.period,
               device_em.fn_em_record_span(to_timestamp(u._ts), u.period) AS span,
               time_bucket(INTERVAL '15 min', to_timestamp(u._ts)) AS bucket,
               COALESCE(to_timestamp(u._ts) < v_fold_before, FALSE) AS old,
               device_em.fn_em_minute_bits(to_timestamp(u._ts), u.period,
                                           time_bucket(INTERVAL '15 min', to_timestamp(u._ts))) AS bits,
               floor(EXTRACT(EPOCH FROM to_timestamp(u._ts)
                     - time_bucket(INTERVAL '15 min', to_timestamp(u._ts))) / 60)::INT + 1 AS slot,
               row_number() OVER w AS rn,
               u.val IS NOT DISTINCT FROM first_value(u.val) OVER w
               AND u.period IS NOT DISTINCT FROM first_value(u.period) OVER w AS same,
               -- One id per stored block and per record, so each is looked up once, never per row.
               dense_rank() OVER (ORDER BY u.device, u.tag, u.domain, u.phase, u.channel,
                                  time_bucket(INTERVAL '15 min', to_timestamp(u._ts))) AS key_id,
               dense_rank() OVER (ORDER BY u.device, u.channel,
                                  time_bucket(INTERVAL '15 min', to_timestamp(u._ts)), u._ts, u.period) AS rec_id,
               dense_rank() OVER (ORDER BY u.device, u.channel,
                                  time_bucket(INTERVAL '15 min', to_timestamp(u._ts))) AS cell_id
          FROM unnest(p_device, p_tag, p_domain, p_phase, p_channel, p_ts, p_val, p_period)
               AS u(device, tag, domain, phase, channel, _ts, val, period)
        -- The bucket follows from the time, so partitioning by it too changes no group and lets one sort serve key_id.
        WINDOW w AS (PARTITION BY u.device, u.tag, u.domain, u.phase, u.channel,
                                  time_bucket(INTERVAL '15 min', to_timestamp(u._ts)), u._ts
                     ORDER BY u.val, u.period)
    ),
    cells AS MATERIALIZED (
        -- Minutes of each touched block that coverage meets, read once per block: a large coverage is never tested per row.
        -- Kept as an array by cell id, so rows read it by position, never through a join.
        SELECT array_agg(device_em.fn_em_cover_bits(c.recorded, k.bucket, TRUE) ORDER BY k.cell_id) AS cov_any
          FROM (SELECT DISTINCT b.cell_id, b.device, b.channel, b.bucket FROM batch b) k
          JOIN chan c
            ON c.device = k.device
           AND c.channel = k.channel
    ),
    dirty AS MATERIALIZED (
        -- Old blocks the rollup still computes, read once for the batch's devices and old range.
        SELECT TRUE AS queued, r.bucket, r.device, r.tag, r.domain, r.phase, r.channel
          FROM device_em.rollup_dirty r
         WHERE r.bucket BETWEEN v_old_lo AND v_old_hi
           AND r.device = ANY(v_old_dev)
           AND r.blocked_at IS NULL
           AND r.abandoned_at IS NULL
    ),
    stored AS MATERIALIZED (
        -- Stored old blocks, read once; materialized so no per-block probe pays chunk exclusion again.
        -- The device filter keeps a compressed chunk to its segments of these devices.
        SELECT e.bucket, e.device, e.tag, e.domain, e.phase, e.channel,
               e.source_kind, e.minute_mask, e.minute_vals, e.sample_count
          FROM device_em.energy_15min e
         WHERE e.bucket BETWEEN v_old_lo AND v_old_hi
           AND e.device = ANY(v_old_dev)
    ),
    blockinfo AS MATERIALIZED (
        -- Each stored block once, by its unique key: whether the rollup still computes it, else its stored row.
        -- Both keys are unique with NULLS NOT DISTINCT, so a block meets at most one row of each.
        SELECT k.key_id, k.old, COALESCE(q.queued, FALSE) AS queued,
               e.bucket IS NOT NULL AS has_row, e.source_kind, e.minute_mask, e.minute_vals, e.sample_count
          FROM (SELECT DISTINCT ON (b.key_id) b.key_id, b.bucket, b.device, b.tag, b.domain, b.phase, b.channel, b.old
                  FROM batch b
                 ORDER BY b.key_id) k
          LEFT JOIN dirty q
            ON k.old
           AND q.bucket = k.bucket AND q.device = k.device AND q.tag = k.tag AND q.domain = k.domain
           AND q.phase IS NOT DISTINCT FROM k.phase
           AND q.channel IS NOT DISTINCT FROM k.channel
          LEFT JOIN stored e
            ON k.old AND q.queued IS NULL
           AND e.bucket = k.bucket AND e.device = k.device AND e.tag = k.tag AND e.domain = k.domain
           AND e.phase IS NOT DISTINCT FROM k.phase
           AND e.channel IS NOT DISTINCT FROM k.channel
    ),
    blockarr AS MATERIALIZED (
        -- The same by key id, as arrays; a row reads its block by position. Fixed-width with no NULL element,
        -- so a position is read directly: one NULL or text element made every read scan from the start.
        SELECT array_agg(bi.queued ORDER BY bi.key_id) AS queued,
               array_agg(bi.has_row ORDER BY bi.key_id) AS has_row,
               -- 0 no source, 1 em_sync, 2 any other.
               array_agg(CASE WHEN bi.source_kind IS NULL THEN 0 WHEN bi.source_kind = 'em_sync' THEN 1 ELSE 2 END
                         ORDER BY bi.key_id) AS source_code,
               array_agg(bi.minute_mask IS NULL ORDER BY bi.key_id) AS no_mask,
               array_agg(COALESCE(bi.minute_mask, 0) ORDER BY bi.key_id) AS minute_mask,
               array_agg(COALESCE(bi.sample_count, 0) ORDER BY bi.key_id) AS sample_count,
               array_agg(bi.minute_vals IS NOT NULL ORDER BY bi.key_id) AS has_vals,
               -- Bit n-1 set: minute n has no value.
               array_agg((SELECT COALESCE(bit_or(1 << (u.n - 1)::INT), 0)
                            FROM unnest(COALESCE(bi.minute_vals, array_fill(NULL::REAL, ARRAY[15])))
                                 WITH ORDINALITY AS u(v, n)
                           WHERE u.v IS NULL) ORDER BY bi.key_id) AS no_val,
               array_agg(array_replace(COALESCE(bi.minute_vals, array_fill(NULL::REAL, ARRAY[15])), NULL, 0::REAL)
                         ORDER BY bi.key_id) AS vals
          FROM blockinfo bi
    ),
    asks AS MATERIALIZED (
        -- Raw time is read back only around records that meet stored time, one bounded range per channel.
        SELECT b.device, b.channel,
               min(b.ts) - INTERVAL '15 min' AS lo,
               max(b.ts + make_interval(secs => COALESCE(b.period, 0))) AS hi
          FROM batch b
         CROSS JOIN blockarr ba
         CROSS JOIN cells cl
         WHERE (NOT b.old OR ba.queued[b.key_id])
           AND (b.old OR cl.cov_any[b.cell_id] & b.bits <> 0)
         GROUP BY b.device, b.channel
    ),
    found AS MATERIALIZED (
        -- One index range on (device, ts) per channel, in its own chunks only.
        SELECT a.device, a.channel, st.tag, st.domain, COALESCE(st.phase, '') AS phase_key,
               st.ts AS s_ts, st.val AS s_val, st.sample_period AS s_period
          FROM asks a
         CROSS JOIN LATERAL (
             SELECT x.tag, x.domain, x.phase, x.ts, x.val, x.sample_period
               FROM device_em.stats x
              WHERE x.device = a.device
                AND x.ts > a.lo
                AND x.ts <= a.hi
                AND x.channel = a.channel
                AND x.source = 'em_sync'
             -- Kept as its own scan, so the planner cannot flatten it into a join over every chunk.
             OFFSET 0
         ) st
    ),
    looked AS MATERIALIZED (
        -- Scalars only: the block arrays never travel with a row into a sort.
        SELECT b.*, NOT b.old OR ba.queued[b.key_id] AS raw_tier,
               cl.cov_any[b.cell_id] & b.bits <> 0 AS meets_stored,
               CASE WHEN b.val IS NULL OR b.val IN ('NaN'::real, 'Infinity'::real, '-Infinity'::real)
                        THEN 'not_finite'
                    WHEN b.period IS NULL OR b.period % 60 <> 0
                         OR EXTRACT(EPOCH FROM b.ts - b.bucket)::BIGINT % 60 <> 0
                         OR b.ts + make_interval(secs => b.period) > b.bucket + INTERVAL '15 min'
                        THEN 'unaligned'
               END AS bad,
               ba.has_row[b.key_id] AS has_row,
               ba.has_row[b.key_id] AND ba.source_code[b.key_id] <> 1 AS live,
               CASE WHEN NOT ba.has_row[b.key_id] THEN 0
                    WHEN NOT ba.no_mask[b.key_id] THEN ba.minute_mask[b.key_id]
                    WHEN device_em.fn_em_block_proven(ba.sample_count[b.key_id], c.period) THEN 32767
               END AS stored_mask,
               -- NULLIF keeps a row with no source unknown here, as the text comparison did.
               ba.has_row[b.key_id] AND NULLIF(ba.source_code[b.key_id], 0) = 1 AND ba.no_mask[b.key_id]
                   AND NOT device_em.fn_em_block_proven(ba.sample_count[b.key_id], c.period) AS legacy_part,
               ba.has_vals[b.key_id] AS has_vals,
               CASE WHEN ba.no_val[b.key_id] & (1 << (b.slot - 1)) = 0 THEN ba.vals[b.key_id][b.slot] END AS slot_val
          FROM batch b
         CROSS JOIN blockarr ba
         CROSS JOIN cells cl
          JOIN chan c
            ON c.device = b.device
           AND c.channel = b.channel
    ),
    judged AS MATERIALIZED (
        SELECT l.*, f.s_ts, f.s_val, f.s_period,
               bool_or(f.s_ts IS NOT NULL) OVER (PARTITION BY l.rec_id) AS rec_stored
          FROM looked l
          -- The stored value of this very minute, matched by key and time.
          LEFT JOIN found f
            ON f.device = l.device
           AND f.channel = l.channel
           AND f.tag = l.tag
           AND f.domain = l.domain
           AND f.phase_key = COALESCE(l.phase, '')
           AND f.s_ts = l.ts
    ),
    weighed AS (
        -- One rule for raw and merged time: a minute is counted once; anything else is held.
        SELECT j.*,
               CASE WHEN j.rn > 1 AND j.same THEN 'copy'
                    WHEN j.bad IS NOT NULL THEN j.bad
                    WHEN j.raw_tier THEN
                        CASE WHEN j.s_ts IS NOT NULL AND j.s_period IS NOT DISTINCT FROM j.period
                                 THEN CASE WHEN j.s_val IS NOT DISTINCT FROM j.val THEN 'dup' ELSE 'conflict' END
                             WHEN j.s_ts IS NOT NULL THEN 'overlap'
                             WHEN NOT j.meets_stored THEN 'new'
                             -- The stored record lacked this value: it is added. No stored record here: another one overlaps.
                             WHEN j.rec_stored THEN 'new'
                             ELSE 'overlap'
                        END
                    WHEN j.legacy_part THEN 'legacy_block'
                    WHEN j.live THEN 'new'
                    WHEN j.stored_mask & j.bits = j.bits THEN
                        CASE WHEN NOT j.has_vals THEN 'dup'
                             -- A set bit without a value belongs to a longer record.
                             WHEN j.slot_val IS NULL THEN 'overlap'
                             WHEN j.slot_val IS NOT DISTINCT FROM j.val THEN 'dup'
                             ELSE 'conflict'
                        END
                    WHEN j.stored_mask & j.bits <> 0 THEN 'overlap'
                    ELSE 'new'
               END AS pre
          FROM judged j
    ),
    ranked AS (
        -- key_id names the same block as its six key columns, so these windows sort integers, not text.
        SELECT w.*,
               COALESCE(bit_or(CASE WHEN w.pre = 'new' THEN w.bits END) OVER (
                   PARTITION BY w.key_id
                   ORDER BY w.ts, w.rn ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS earlier_all,
               bool_or(w.pre = 'new' AND w.period > 60) OVER (
                   PARTITION BY w.key_id) AS multi,
               row_number() OVER (
                   PARTITION BY w.key_id
                   ORDER BY w.ts, w.rn) AS pos
          FROM weighed w
    ),
    accepted AS (
        -- Blocks with a record longer than a minute, usually none: only records accepted before block later minutes.
        SELECT a.key_id, f.pos, f.before
          FROM (
              SELECT r.key_id, array_agg(r.bits ORDER BY r.pos) AS bits, array_agg(r.pre = 'new' ORDER BY r.pos) AS cand
                FROM ranked r
               WHERE r.multi
               GROUP BY r.key_id
          ) a
         CROSS JOIN LATERAL unnest(device_em.fn_em_accepted_before(a.bits, a.cand)) WITH ORDINALITY AS f(before, pos)
    ),
    greedy AS (
        -- With one-minute records alone, every earlier candidate is an accepted one.
        SELECT r.*, CASE WHEN r.multi THEN COALESCE(x.before, 0) ELSE r.earlier_all END AS earlier
          FROM ranked r
          LEFT JOIN accepted x
            ON x.key_id = r.key_id
           AND x.pos = r.pos
    ),
    decided AS MATERIALIZED (
        SELECT r.*,
               CASE WHEN r.pre <> 'new' THEN r.pre
                    WHEN r.earlier & r.bits <> 0 THEN
                        CASE WHEN r.rn > 1 AND r.earlier & r.bits = r.bits THEN 'conflict' ELSE 'overlap' END
                    WHEN r.raw_tier THEN 'raw'
                    WHEN r.live THEN
                        -- Meter minutes replace a live block only when they fill it.
                        CASE WHEN bit_or(CASE WHEN r.pre = 'new' AND r.earlier & r.bits = 0 THEN r.bits END) OVER (
                                      PARTITION BY r.key_id) = 32767
                             THEN 'merge' ELSE 'live_block' END
                    ELSE 'merge'
               END AS action
          FROM greedy r
    ),
    settled AS MATERIALIZED (
        -- A record whose energy value differs from the stored minute is one second record: all its values are held.
        SELECT d.device, d.tag, d.domain, d.phase, d.channel, d.ts, d.val, d.period, d.span, d.bucket,
               d.rn, d.raw_tier,
               CASE WHEN x.ts IS NOT NULL AND d.action IN ('raw', 'merge', 'dup', 'copy')
                    THEN 'conflict' ELSE d.action END AS action
          FROM decided d
          -- Records with a conflicting energy value, usually none: a hash probe, not a sort of the batch.
          LEFT JOIN (
              SELECT DISTINCT c.device, c.channel, c.ts, COALESCE(c.period, -1) AS period, c.rn
                FROM decided c
               WHERE c.action = 'conflict' AND device_em.fn_em_keeps_minute_vals(c.tag)
          ) x
            ON x.device = d.device
           AND x.channel = d.channel
           AND x.ts = d.ts
           AND x.period = COALESCE(d.period, -1)
           AND x.rn = d.rn
    ),
    ins AS MATERIALIZED (
        INSERT INTO device_em.stats
            (device, tag, domain, phase, channel, ts, val, source, sample_period)
        SELECT d.device, d.tag, d.domain, d.phase, d.channel, d.ts, d.val, p_source, d.period
          FROM settled d
         WHERE d.action = 'raw'
         ORDER BY d.device, d.tag, d.domain, d.phase, d.channel, d.ts
        RETURNING device, tag, domain, phase, channel, ts
    ),
    blocks AS MATERIALIZED (
        -- Only the values the upsert stores: the unused outputs are then never computed.
        SELECT k.bucket, k.device, k.tag, k.domain, k.phase, k.channel,
               b.sum_val, b.sample_count, b.min_val, b.max_val, b.input_source, b.minute_mask, b.minute_vals
          FROM (
              SELECT d.bucket, d.device, d.tag, d.domain, d.phase, d.channel,
                     array_agg(d.ts) AS ts, array_agg(d.val) AS val,
                     array_agg(p_source) AS source, array_agg(d.period) AS period
                FROM settled d
               WHERE d.action = 'merge'
               GROUP BY 1, 2, 3, 4, 5, 6
          ) k
         CROSS JOIN LATERAL device_em.fn_rollup_bucket_values(
             k.ts, k.val, k.source, k.period, k.bucket, k.bucket + INTERVAL '15 min') b
    ),
    merged AS MATERIALIZED (
        INSERT INTO device_em.energy_15min
            (bucket, device, tag, domain, phase, channel,
             sum_val, sample_count, min_val, max_val, source_kind, source_expiry_id,
             minute_mask, minute_vals)
        SELECT bl.bucket, bl.device, bl.tag, bl.domain, bl.phase, bl.channel,
               bl.sum_val, bl.sample_count, bl.min_val, bl.max_val, bl.input_source,
               COALESCE((
                   SELECT max(x.id)
                     FROM device_em.stats_expiry x
                    WHERE x.range_start < bl.bucket + INTERVAL '15 min'
                      AND x.range_end > bl.bucket
               ), 0),
               bl.minute_mask,
               CASE WHEN device_em.fn_em_keeps_minute_vals(bl.tag) THEN bl.minute_vals END
          FROM blocks bl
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
    final AS MATERIALIZED (
        -- A block the locked-row check refused is held; the row-by-row look only runs when one was refused.
        SELECT d.*,
               CASE WHEN d.action = 'merge'
                         AND (SELECT count(*) FROM merged) < (SELECT count(*) FROM blocks)
                         AND NOT EXISTS (
                             SELECT 1 FROM merged m
                              WHERE m.bucket = d.bucket AND m.device = d.device AND m.tag = d.tag
                                AND m.domain = d.domain AND m.phase IS NOT DISTINCT FROM d.phase
                                AND m.channel IS NOT DISTINCT FROM d.channel)
                    THEN 'overlap' ELSE d.action END AS result
          FROM settled d
    ),
    held AS (
        INSERT INTO device_em.em_record_hold
            (device, channel, tag, domain, phase, ts, val, sample_period, source, pull_from, reason)
        SELECT f.device, f.channel, f.tag, f.domain, f.phase, f.ts, f.val, f.period, p_source,
               p.created, f.result
          FROM final f
          LEFT JOIN pulls p
            ON p.device = f.device
           AND p.channel = f.channel
         WHERE f.result NOT IN ('raw', 'merge', 'dup', 'copy')
         ORDER BY 1, 2, 6, 3
        ON CONFLICT DO NOTHING
        RETURNING 1
    ),
    recs AS (
        -- A record's time counts as recorded only when its energy value is counted.
        SELECT f.device, f.channel::INT AS channel, f.span,
               CASE WHEN bool_or(f.tag = 'total_act_energy')
                    THEN bool_or(f.tag = 'total_act_energy' AND f.result IN ('raw', 'merge', 'dup', 'copy'))
                    ELSE bool_and(f.result IN ('raw', 'merge', 'dup', 'copy')) END AS kept,
               CASE WHEN bool_or(f.tag = 'total_act_energy')
                    THEN bool_or(f.tag = 'total_act_energy' AND f.result IN ('raw', 'merge'))
                    ELSE bool_or(f.result IN ('raw', 'merge')) END AS written,
               bool_or(f.result NOT IN ('raw', 'merge', 'dup', 'copy', 'conflict')) AS held,
               bool_or(f.raw_tier) AS raw_tier,
               f.ts,
               bool_or(f.action = 'raw' AND f.tag = 'total_act_energy') AS raw_energy,
               max(f.period) FILTER (WHERE f.action = 'raw' AND f.tag = 'total_act_energy') AS raw_period
          FROM final f
         GROUP BY f.device, f.channel, f.ts, f.span
    ),
    added AS (
        SELECT r.device, r.channel,
               range_agg(r.span) FILTER (WHERE r.kept) AS span,
               range_agg(r.span) FILTER (WHERE r.kept AND r.written) AS written,
               range_agg(r.span) FILTER (WHERE NOT r.kept AND r.held) AS held,
               -- The newest raw energy record of each channel carries its period: one pass, no per-channel probe.
               max(r.ts) FILTER (WHERE r.raw_energy) AS np_ts,
               (array_agg(r.raw_period ORDER BY r.ts DESC) FILTER (WHERE r.raw_energy))[1] AS np_period
          FROM recs r
         GROUP BY 1, 2
    ),
    touched AS (
        SELECT f.device, f.channel::INT AS channel,
               range_agg(tstzrange(f.bucket, f.bucket + INTERVAL '15 min')) AS blocks
          FROM final f
         WHERE NOT f.raw_tier
         GROUP BY 1, 2
    ),
    cov AS (
        SELECT c.device, c.channel, c.created,
               c.recorded + COALESCE(a.span, '{}'::tstzmultirange) AS recorded,
               COALESCE(a.held, '{}'::tstzmultirange) AS held,
               COALESCE(a.written, '{}'::tstzmultirange) AS written,
               a.np_ts, a.np_period,
               -- Below the old watermark everything is covered, a gap or held; before it lies time never asked for.
               COALESCE(t.blocks, '{}'::tstzmultirange)
                   * tstzmultirange(tstzrange(to_timestamp(c.created), NULL))
                   + COALESCE(a.held, '{}'::tstzmultirange) AS touched
          FROM chan c
          LEFT JOIN added a
            ON a.device = c.device
           AND a.channel = c.channel
          LEFT JOIN touched t
            ON t.device = c.device
           AND t.channel = c.channel
    ),
    held_gaps AS (
        -- Held records and device gaps past each watermark, read for every channel in one pass, not once per channel.
        SELECT x.device, x.channel, range_agg(x.span) AS spans
          FROM (
              SELECT h.device, c.channel, device_em.fn_em_record_span(h.ts, h.sample_period) AS span
                FROM chan c
                JOIN device_em.em_record_hold h
                  ON h.device = c.device
                 AND h.channel = c.channel
                 AND h.reason <> 'conflict'
                 AND h.ts >= to_timestamp(c.created) - INTERVAL '1 hour'
              UNION ALL
              SELECT g.device, c.channel, tstzrange(g.gap_from, g.gap_to)
                FROM chan c
                JOIN device_em.em_device_gap g
                  ON g.device = c.device
                 AND g.channel = c.channel
                 AND g.gap_to > to_timestamp(c.created)
          ) x
         GROUP BY 1, 2
    ),
    mark AS MATERIALIZED (
        SELECT v.device, v.channel, v.created AS old_created, v.recorded, v.written, v.touched,
               v.np_ts, v.np_period,
               CASE WHEN v.created IS NULL THEN NULL
                    ELSE GREATEST(v.created, COALESCE((
                        SELECT floor(EXTRACT(EPOCH FROM upper(p)))::BIGINT
                          FROM unnest(v.recorded + v.held + COALESCE(o.spans, '{}'::tstzmultirange)) AS p
                         WHERE p @> to_timestamp(v.created)
                   ), v.created))
               END AS created
          FROM cov v
          LEFT JOIN held_gaps o
            ON o.device = v.device
           AND o.channel = v.channel
    ),
    rawb AS (
        SELECT i.device, i.channel::INT AS channel,
               range_agg(tstzrange(time_bucket(INTERVAL '15 min', i.ts),
                                   time_bucket(INTERVAL '15 min', i.ts) + INTERVAL '15 min')) AS b
          FROM ins i
         GROUP BY 1, 2
    ),
    upd AS (
        -- Coverage is kept whole: it is what stops a re-pull from merging a minute twice.
        UPDATE device_em.sync s
           SET recorded = m.recorded,
               created = m.created,
               period = CASE WHEN m.np_ts >= COALESCE(s.period_at, '-infinity') THEN m.np_period ELSE s.period END,
               period_at = CASE WHEN m.np_ts >= COALESCE(s.period_at, '-infinity') THEN m.np_ts ELSE s.period_at END
          FROM mark m
         WHERE s.device = m.device
           AND s.channel = m.channel
           AND (s.recorded IS DISTINCT FROM m.recorded
                OR s.created IS DISTINCT FROM m.created
                OR m.np_ts >= COALESCE(s.period_at, '-infinity'))
        RETURNING 1
    )
    SELECT (SELECT count(*) FROM final f WHERE f.result IN ('raw', 'merge')),
           array_agg(m.created ORDER BY m.device, m.channel),
           array_agg(m.written ORDER BY m.device, m.channel),
           array_agg(m.touched ORDER BY m.device, m.channel),
           array_agg(rb.b ORDER BY m.device, m.channel)
      INTO v_count, v_new_created, v_written, v_touched, v_rawb
      FROM mark m
      LEFT JOIN rawb rb
        ON rb.device = m.device
       AND rb.channel = m.channel
     CROSS JOIN (SELECT count(*) FROM held) ensure_held_exec
     CROSS JOIN (SELECT count(*) FROM upd) ensure_upd_exec;
    END IF;
    END IF;

    -- A missing range closes only for minutes this transaction wrote.
    WITH w AS (
        SELECT x.device, x.channel, x.written
          FROM unnest(v_dev, v_ch, v_written) AS x(device, channel, written)
         WHERE NOT isempty(x.written)
    ),
    closed AS (
        UPDATE device_em.em_incomplete_range r
           SET resolved_at = now()
          FROM w
         WHERE r.device = w.device
           AND r.channel = w.channel
           AND r.kind = 'missing_records'
           AND r.resolved_at IS NULL
           AND tstzmultirange(tstzrange(r.range_from, r.range_to)) && w.written
        RETURNING r.device, r.channel, r.tag, r.range_from, r.range_to, r.reason, w.written
    )
    INSERT INTO device_em.em_incomplete_range
        (device, channel, kind, tag, range_from, range_to, reason)
    SELECT c.device, c.channel, 'missing_records', c.tag, lower(p), upper(p), c.reason
      FROM closed c
     CROSS JOIN LATERAL unnest(tstzmultirange(tstzrange(c.range_from, c.range_to)) - c.written) AS p
     ORDER BY 1, 2, 5
    ON CONFLICT DO NOTHING;

    -- Old time a write touched but did not record reads missing until a record fills it.
    INSERT INTO device_em.em_incomplete_range
        (device, channel, kind, tag, range_from, range_to)
    SELECT t.device, t.channel, 'missing_records', 'total_act_energy', lower(p), upper(p)
      FROM unnest(v_dev, v_ch, v_touched) AS t(device, channel, touched)
      JOIN device_em.sync s
        ON s.device = t.device
       AND s.channel = t.channel
     CROSS JOIN LATERAL unnest(
             t.touched - s.recorded
             - COALESCE((
                   SELECT range_agg(tstzrange(g.gap_from, g.gap_to))
                     FROM device_em.em_device_gap g
                    WHERE g.device = t.device AND g.channel = t.channel
                      AND g.gap_to > lower(t.touched) AND g.gap_from < upper(t.touched)
               ), '{}'::tstzmultirange)
             - COALESCE((
                   SELECT range_agg(tstzrange(r.range_from, r.range_to))
                     FROM device_em.em_incomplete_range r
                    WHERE r.device = t.device AND r.channel = t.channel
                      AND r.kind = 'missing_records' AND r.resolved_at IS NULL
                      AND r.range_to > lower(t.touched) AND r.range_from < upper(t.touched)
               ), '{}'::tstzmultirange)
         ) AS p
     WHERE NOT isempty(t.touched)
     ORDER BY 1, 2, 5
    ON CONFLICT DO NOTHING;

    -- Blocks the watermark closed, and closed blocks that got raw minutes now, are built once from raw.
    -- A channel closed at or past its new watermark block with no raw written has nothing to build or move.
    IF EXISTS (
        SELECT 1
          FROM unnest(v_closed, v_new_created, v_rawb) AS x(closed, created, rawb)
         WHERE x.closed IS NULL
            OR NOT COALESCE(isempty(x.rawb), TRUE)
            OR time_bucket(INTERVAL '15 min', to_timestamp(x.created)) > x.closed
    ) THEN
        PERFORM device_em.fn_em_close_blocks_v7(
            v_dev, v_ch,
            ARRAY(SELECT COALESCE(x.closed, time_bucket(INTERVAL '15 min', to_timestamp(x.old_created)))
                    FROM unnest(v_closed, v_created) WITH ORDINALITY AS x(closed, old_created, i) ORDER BY x.i),
            ARRAY(SELECT time_bucket(INTERVAL '15 min', to_timestamp(x.created))
                    FROM unnest(v_new_created) WITH ORDINALITY AS x(created, i) ORDER BY x.i),
            v_rawb, v_fold_before);
    END IF;

    -- A pulled channel's staged writes are built once its bookmark has left their UTC day; live writes leave
    -- them to the next pull or the sweep job.
    PERFORM device_em.fn_em_history_stage_build(
        array_agg(x.device), array_agg(x.channel),
        array_agg(COALESCE(time_bucket(INTERVAL '1 day', to_timestamp(x.created)), '-infinity')))
       FROM unnest(v_dev, v_ch, v_new_created) AS x(device, channel, created)
      WHERE (x.device, x.channel) IN (SELECT u.device, u.channel FROM unnest(p_sync_device, p_sync_channel) AS u(device, channel));
    RETURN v_count;
END;
$$;
