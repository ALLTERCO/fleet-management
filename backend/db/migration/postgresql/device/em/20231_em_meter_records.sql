-- EM meter records: raw for the retention window, older records merged into 15-minute blocks under a minute mask or held,
-- coverage and holes per channel, counter readings and the daily counter check, and blocks built in the write call (v7).
-- Safe where the earlier EM files of this release already ran: every step replaces or checks first.
-- Decision records: em-record-ingest-incremental-coverage, em-ingest-close-in-write-call, em-billing-counter-total (maintainers).
--------------UP
SET search_path TO device_em, public;

-- Bit i is minute i of the block; NULL marks a block written before the mask existed.
ALTER TABLE device_em.energy_15min ADD COLUMN IF NOT EXISTS minute_mask INT;

-- Value of each minute's record, so a second, different value for a stored minute is told from a re-send.
ALTER TABLE device_em.energy_15min ADD COLUMN IF NOT EXISTS minute_vals REAL[];

-- Set once the completeness sweep has sealed the channel's trimmed old coverage.
ALTER TABLE device_em.sync ADD COLUMN IF NOT EXISTS history_sealed_at TIMESTAMPTZ;

-- Meter records that cannot be merged without counting twice or counting a bad value; kept, never summed.
CREATE TABLE IF NOT EXISTS device_em.em_record_hold (
    id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    device        INT NOT NULL,
    channel       SMALLINT NOT NULL,
    tag           VARCHAR(30) NOT NULL,
    domain        VARCHAR(16) NOT NULL,
    phase         VARCHAR(1),
    ts            TIMESTAMPTZ NOT NULL,
    val           REAL,
    sample_period INT,
    source        VARCHAR(16) NOT NULL,
    pull_from     BIGINT,
    reason        VARCHAR(16) NOT NULL
        CHECK (reason IN ('overlap', 'not_finite', 'conflict', 'legacy_block', 'live_block', 'unaligned')),
    held_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- A re-sent record is held once.
CREATE UNIQUE INDEX IF NOT EXISTS em_record_hold_record
    ON device_em.em_record_hold (device, channel, ts, tag, domain, phase, val, sample_period)
    NULLS NOT DISTINCT;

-- Start of the first UTC day the daily counter check has not compared yet.
ALTER TABLE device_em.em_completeness_state ADD COLUMN IF NOT EXISTS counter_day_checked_to TIMESTAMPTZ;

-- When the meter last listed the time it holds (EMData.GetRecords) for this channel.
ALTER TABLE device_em.em_completeness_state ADD COLUMN IF NOT EXISTS meter_checked_at TIMESTAMPTZ;

-- One reading per EM channel per 15-minute step; no retention policy, like the energy_15min that bills read.
CREATE TABLE IF NOT EXISTS device_em.em_counter_reading (
    bucket      TIMESTAMP WITH TIME ZONE NOT NULL,
    device      INT NOT NULL,
    channel     SMALLINT NOT NULL,
    -- The physical meter (external id) that sent it: a hardware swap keeps the device id.
    meter_id    VARCHAR(50) NOT NULL,
    meter_ts    TIMESTAMP WITH TIME ZONE NOT NULL,
    received_at TIMESTAMP WITH TIME ZONE NOT NULL,
    act_wh      DOUBLE PRECISION,
    act_ret_wh  DOUBLE PRECISION,
    CHECK (act_wh IS NOT NULL OR act_ret_wh IS NOT NULL),
    PRIMARY KEY (device, channel, bucket)
);

SELECT create_hypertable('device_em.em_counter_reading', 'bucket',
    chunk_time_interval => INTERVAL '30 days', if_not_exists => TRUE);

-- Set once: a second ALTER on a hypertable with compressed chunks is refused.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM timescaledb_information.hypertables
                    WHERE hypertable_schema = 'device_em' AND hypertable_name = 'em_counter_reading'
                      AND compression_enabled) THEN
        ALTER TABLE device_em.em_counter_reading SET (
            timescaledb.compress = TRUE,
            timescaledb.compress_segmentby = 'device',
            timescaledb.compress_orderby = 'channel, bucket'
        );
    END IF;
END;
$$;

SELECT add_compression_policy('device_em.em_counter_reading',
    compress_after => INTERVAL '7 days', if_not_exists => TRUE);

ALTER TABLE device_em.sync ADD COLUMN IF NOT EXISTS period INT;

ALTER TABLE device_em.sync ADD COLUMN IF NOT EXISTS period_at TIMESTAMPTZ;

-- Blocks of the raw tier before this point are closed for the channel; 20232 seeds it.
ALTER TABLE device_em.sync ADD COLUMN IF NOT EXISTS closed_to TIMESTAMPTZ;

-- A held key is no work the rollup can do, so only due unheld keys pause history pulls.
DROP FUNCTION IF EXISTS device_em.fn_rollup_pull_pause_stats();

-- One expression without FROM, so the planner inlines it; epoch arithmetic keeps it immutable.
CREATE OR REPLACE FUNCTION device_em.fn_em_minute_bits(
    p_ts     TIMESTAMPTZ,
    p_period INT,
    p_from   TIMESTAMPTZ
)
RETURNS INT
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
    SELECT CASE WHEN EXTRACT(EPOCH FROM p_ts - p_from) < 0 OR EXTRACT(EPOCH FROM p_ts - p_from) >= 900 THEN 0
                ELSE ((1 << (GREATEST(floor(EXTRACT(EPOCH FROM p_ts - p_from) / 60)::INT,
                                      LEAST(14, ceil((EXTRACT(EPOCH FROM p_ts - p_from) + COALESCE(p_period, 0)) / 60)::INT - 1))
                             + 1)) - 1)
                     - ((1 << floor(EXTRACT(EPOCH FROM p_ts - p_from) / 60)::INT) - 1)
           END
$$;

-- One block's values from its records, the rule the rollup and the history fold share.
CREATE OR REPLACE FUNCTION device_em.fn_rollup_bucket_values(
    p_ts     TIMESTAMPTZ[],
    p_val    REAL[],
    p_source VARCHAR(16)[],
    p_period INT[],
    p_from   TIMESTAMPTZ,
    p_to     TIMESTAMPTZ
)
RETURNS TABLE (
    sum_val       DOUBLE PRECISION,
    sample_count  BIGINT,
    min_val       DOUBLE PRECISION,
    max_val       DOUBLE PRECISION,
    input_source  TEXT,
    conflict      BOOLEAN,
    single_source BOOLEAN,
    full_sync     BOOLEAN,
    minute_mask   INT,
    minute_vals   REAL[]
)
LANGUAGE sql
STABLE
PARALLEL SAFE
AS $$
    WITH raw AS (
        SELECT r.ts, r.val, r.source, r.sample_period
          FROM unnest(p_ts, p_val, p_source, p_period) AS r(ts, val, source, sample_period)
    ), chosen AS (
        SELECT * FROM raw
        WHERE source='em_sync' OR NOT EXISTS (SELECT 1 FROM raw WHERE source='em_sync')
    ), readings AS (
        SELECT ts, min(val::double precision) AS val, max(sample_period) AS period,
               bool_or(source='em_sync') AS synced,
               count(DISTINCT val) > 1 OR count(DISTINCT sample_period) > 1
                 OR bool_or(val IS NULL OR val IN ('NaN'::real, 'Infinity'::real, '-Infinity'::real)) AS conflict
        FROM chosen GROUP BY ts
    )
    SELECT sum(val), count(*), min(val), max(val),
           CASE WHEN bool_or(synced) THEN 'em_sync' ELSE 'live' END,
           COALESCE(bool_or(conflict), false),
           (SELECT bool_and(source='em_sync' AND source IS NOT NULL)
                OR bool_and(source='live' AND source IS NOT NULL) FROM raw),
           COALESCE(
               bool_and(synced AND period IS NOT NULL)
               AND sum(period::bigint)=EXTRACT(EPOCH FROM p_to-p_from)
               AND range_agg(tstzrange(ts, ts + period * INTERVAL '1 second', '[)'))
                   = tstzmultirange(tstzrange(p_from, p_to, '[)')),
               false
           ),
           -- A live block has no meter minutes, so it carries no mask.
           CASE WHEN bool_or(synced) THEN COALESCE(bit_or(device_em.fn_em_minute_bits(ts, period, p_from)), 0) END,
           CASE WHEN bool_or(synced) THEN (SELECT array_agg(v.val ORDER BY v.slot)
              FROM (SELECT i AS slot,
                           (SELECT min(r.val)::REAL FROM readings r
                             WHERE r.ts >= p_from + i * INTERVAL '1 min'
                               AND r.ts < p_from + (i + 1) * INTERVAL '1 min') AS val
                      FROM generate_series(0, 14) i) v) END
    FROM readings;
$$;

-- Only the energy counters keep minute values: they decide whether a re-sent record is the same record.
CREATE OR REPLACE FUNCTION device_em.fn_em_keeps_minute_vals(p_tag VARCHAR(30))
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
    SELECT p_tag IN ('total_act_energy', 'total_act_ret_energy');
$$;

-- Slot by slot, the value already stored wins; slots of a merge never overlap.
CREATE OR REPLACE FUNCTION device_em.fn_em_merge_minute_vals(
    p_old REAL[],
    p_new REAL[]
)
RETURNS REAL[]
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
    SELECT CASE WHEN p_old IS NULL AND p_new IS NULL THEN NULL
                ELSE (SELECT array_agg(COALESCE(p_old[i], p_new[i]) ORDER BY i) FROM generate_series(1, 15) i)
           END;
$$;

-- Reads built coverage for any window: folded history has no stats rows.
CREATE OR REPLACE FUNCTION device_em.fn_em_channel_coverage(
    p_device  INT,
    p_channel INT,
    p_from    TIMESTAMPTZ,
    p_to      TIMESTAMPTZ
)
RETURNS tstzmultirange
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_window   tstzmultirange := tstzmultirange(tstzrange(p_from, p_to));
    v_recorded tstzmultirange;
BEGIN
    SELECT s.recorded INTO v_recorded
      FROM device_em.sync s
     WHERE s.device = p_device
       AND s.channel = p_channel;
    IF v_recorded IS NULL THEN
        RETURN device_em.fn_em_record_coverage(p_device, p_channel, p_from, p_to)
               * v_window;
    END IF;
    RETURN (v_recorded + COALESCE((
               SELECT range_agg(tstzrange(g.gap_from, g.gap_to))
                 FROM device_em.em_device_gap g
                WHERE g.device = p_device
                  AND g.channel = p_channel
                  AND g.gap_to > p_from
                  AND g.gap_from < p_to
           ), '{}'::tstzmultirange)) * v_window;
END;
$$;

-- Reads built coverage for any window, as fn_em_channel_coverage does.
CREATE OR REPLACE FUNCTION device_em.fn_em_scan_missing(
    p_device   INT,
    p_channel  INT,
    p_until    TIMESTAMP WITH TIME ZONE,
    p_max_span INTERVAL
)
RETURNS VOID
LANGUAGE plpgsql
AS $$
DECLARE
    v_from     TIMESTAMP WITH TIME ZONE;
    v_start    TIMESTAMP WITH TIME ZONE;
    v_last     TIMESTAMP WITH TIME ZONE;
    v_horizon  TIMESTAMP WITH TIME ZONE;
    v_recorded tstzmultirange;
BEGIN
    SELECT s.scanned_to INTO v_from
      FROM device_em.em_completeness_state s
     WHERE s.device = p_device AND s.channel = p_channel
       FOR UPDATE;
    v_start := COALESCE(v_from, p_until - p_max_span);
    SELECT s.recorded INTO v_recorded
      FROM device_em.sync s
     WHERE s.device = p_device AND s.channel = p_channel;
    IF v_recorded IS NOT NULL THEN
        SELECT max(upper(p)) INTO v_last
          FROM unnest(v_recorded) AS p
         WHERE upper(p) > v_start
           AND lower(p) < p_until;
    ELSE
        SELECT max(st.ts + make_interval(secs => st.sample_period)) INTO v_last
          FROM device_em.stats st
         WHERE st.device = p_device
           AND st.channel = p_channel
           AND st.tag = 'total_act_energy'
           AND st.source = 'em_sync'
           AND st.sample_period IS NOT NULL
           AND st.ts >= v_start
           AND st.ts < p_until;
    END IF;
    v_horizon := LEAST(p_until, COALESCE(v_last, p_until));
    IF v_from IS NULL THEN
        INSERT INTO device_em.em_completeness_state (device, channel, scanned_to)
        VALUES (p_device, p_channel, v_horizon);
        RETURN;
    END IF;
    IF v_last IS NULL THEN
        RETURN;
    END IF;
    v_horizon := LEAST(v_horizon, v_from + p_max_span);
    IF v_horizon <= v_from THEN
        RETURN;
    END IF;
    -- Time already marked missing is left out, so a held minute's range never hides its uncovered neighbours.
    INSERT INTO device_em.em_incomplete_range
        (device, channel, kind, tag, range_from, range_to)
    SELECT p_device, p_channel, 'missing_records', 'total_act_energy',
           lower(piece), upper(piece)
      FROM unnest(
               tstzmultirange(tstzrange(v_from, v_horizon))
               - device_em.fn_em_channel_coverage(
                     p_device, p_channel, v_from, v_horizon)
               - COALESCE((
                     SELECT range_agg(tstzrange(r.range_from, r.range_to))
                       FROM device_em.em_incomplete_range r
                      WHERE r.device = p_device AND r.channel = p_channel
                        AND r.kind = 'missing_records' AND r.resolved_at IS NULL
                        AND r.range_to > v_from AND r.range_from < v_horizon
                 ), '{}'::tstzmultirange)
           ) AS piece
    ON CONFLICT DO NOTHING;
    UPDATE device_em.em_completeness_state
       SET scanned_to = v_horizon
     WHERE device = p_device AND channel = p_channel;
END;
$$;

-- The stored period first; raw is read only for a channel that has none yet.
CREATE OR REPLACE FUNCTION device_em.fn_em_channel_period(
    p_device  INT,
    p_channel INT
)
RETURNS INT
LANGUAGE sql
STABLE
AS $$
    SELECT COALESCE(
        (SELECT s.period FROM device_em.sync s WHERE s.device = p_device AND s.channel = p_channel),
        (SELECT st.sample_period
           FROM device_em.stats st
          WHERE st.device = p_device
            AND st.channel = p_channel
            AND st.tag = 'total_act_energy'
            AND st.source = 'em_sync'
            AND st.sample_period IS NOT NULL
          ORDER BY st.ts DESC
          LIMIT 1),
        60);
$$;

-- A block written before the mask is whole only when its own count fills it at the channel's period.
CREATE OR REPLACE FUNCTION device_em.fn_em_block_proven(
    p_sample_count BIGINT,
    p_period       INT
)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
    SELECT COALESCE(p_sample_count * p_period >= 900, FALSE);
$$;

-- Minutes of the block at p_bucket that coverage touches (p_any) or holds whole, as mask bits.
CREATE OR REPLACE FUNCTION device_em.fn_em_cover_bits(
    p_recorded tstzmultirange,
    p_bucket   TIMESTAMPTZ,
    p_any      BOOLEAN
)
RETURNS INT
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
    SELECT COALESCE(sum(1 << i), 0)::INT
      FROM generate_series(0, 14) i
     WHERE CASE WHEN p_any
                THEN p_recorded && tstzrange(p_bucket + i * INTERVAL '1 min', p_bucket + (i + 1) * INTERVAL '1 min')
                ELSE p_recorded @> tstzrange(p_bucket + i * INTERVAL '1 min', p_bucket + (i + 1) * INTERVAL '1 min')
           END;
$$;

-- Trimmed old time counts as recorded only where a whole meter block proves every minute.
CREATE OR REPLACE FUNCTION device_em.fn_em_coverage_seal(
    p_device  INT,
    p_channel INT,
    p_floor   TIMESTAMPTZ
)
RETURNS tstzmultirange
LANGUAGE sql
STABLE
AS $$
    SELECT CASE WHEN p_floor IS NULL OR p_floor = '-infinity'::TIMESTAMPTZ
                THEN '{}'::tstzmultirange
                ELSE COALESCE((
                         SELECT range_agg(tstzrange(e.bucket, e.bucket + INTERVAL '15 min'))
                           FROM device_em.energy_15min e
                          CROSS JOIN (SELECT device_em.fn_em_channel_period(p_device, p_channel) AS s) per
                          WHERE e.device = p_device
                            AND e.channel = p_channel
                            AND e.tag = 'total_act_energy'
                            AND e.source_kind = 'em_sync'
                            AND e.bucket < p_floor
                            AND (e.minute_mask = 32767
                                 OR (e.minute_mask IS NULL AND device_em.fn_em_block_proven(e.sample_count, per.s)))
                     ), '{}'::tstzmultirange) * tstzmultirange(tstzrange(NULL, p_floor))
           END;
$$;

-- Built coverage also holds the proven old blocks below p_from, so no old minute is merged twice.
CREATE OR REPLACE FUNCTION device_em.fn_em_stats_coverage(
    p_device  INT,
    p_channel INT,
    p_from    TIMESTAMPTZ
)
RETURNS tstzmultirange
LANGUAGE sql
STABLE
AS $$
    SELECT COALESCE(
               range_agg(tstzrange(st.ts, st.ts + make_interval(secs => st.sample_period))),
               '{}'::tstzmultirange)
           + device_em.fn_em_coverage_seal(p_device, p_channel, p_from)
      FROM device_em.stats st
     WHERE st.device = p_device
       AND st.channel = p_channel
       AND st.tag = 'total_act_energy'
       AND st.source = 'em_sync'
       AND st.sample_period IS NOT NULL
       -- A record starting up to an hour earlier can still cover p_from.
       AND st.ts >= p_from - INTERVAL '1 hour';
$$;

-- Time of held records: accounted for, so pulls move on, but never covered, so it reads missing.
CREATE OR REPLACE FUNCTION device_em.fn_em_held_spans(
    p_device  INT,
    p_channel INT,
    p_from    TIMESTAMPTZ
)
RETURNS tstzmultirange
LANGUAGE sql
STABLE
AS $$
    SELECT COALESCE(range_agg(device_em.fn_em_record_span(h.ts, h.sample_period)), '{}'::tstzmultirange)
      FROM device_em.em_record_hold h
     WHERE h.device = p_device
       AND h.channel = p_channel
       AND h.reason <> 'conflict'
       AND h.ts >= p_from - INTERVAL '1 hour';
$$;

CREATE OR REPLACE FUNCTION device_em.fn_em_sync_open_holes_v2(
    p_devices     INT[],
    p_per_channel INT
)
RETURNS TABLE (
    device    INT,
    channel   INT,
    hole_from BIGINT,
    hole_to   BIGINT,
    hole_rank INT
)
LANGUAGE sql
STABLE
AS $$
    SELECT s.device, s.channel, h.hole_from, h.hole_to,
           row_number() OVER (PARTITION BY s.device, s.channel ORDER BY h.hole_from)::INT
      FROM device_em.sync s
     CROSS JOIN LATERAL (
         SELECT EXTRACT(EPOCH FROM lower(p))::BIGINT AS hole_from,
                EXTRACT(EPOCH FROM upper(p))::BIGINT AS hole_to
           FROM device_em.em_incomplete_range r
          CROSS JOIN LATERAL unnest(
              tstzmultirange(tstzrange(r.range_from, r.range_to))
              - device_em.fn_em_channel_coverage(r.device, r.channel, r.range_from, r.range_to)
              -- Held time is not asked for again.
              - device_em.fn_em_held_spans(r.device, r.channel, r.range_from)
          ) AS p
          WHERE r.device = s.device
            AND r.channel = s.channel
            AND r.kind = 'missing_records'
            AND r.resolved_at IS NULL
            -- Time the meter no longer holds is never asked for again.
            AND r.reason IS DISTINCT FROM 'not_on_meter'
            AND r.range_to <= to_timestamp(s.created)
          ORDER BY r.range_from, lower(p)
          LIMIT GREATEST(p_per_channel, 1)
     ) h
     WHERE s.device = ANY(p_devices)
       AND s.channel IS NOT NULL
       AND s.created IS NOT NULL
     ORDER BY s.device, s.channel, h.hole_from;
$$;

-- The oldest open hole per channel, for callers that take one.
CREATE OR REPLACE FUNCTION device_em.fn_em_sync_open_holes(p_devices INT[])
RETURNS TABLE (
    device    INT,
    channel   INT,
    hole_from BIGINT,
    hole_to   BIGINT
)
LANGUAGE sql
STABLE
AS $$
    SELECT h.device, h.channel, h.hole_from, h.hole_to
      FROM device_em.fn_em_sync_open_holes_v2(p_devices, 1) h
     ORDER BY h.device, h.channel;
$$;

-- One check status per stored block: exact, partial, not_on_meter (the meter has no record), or legacy.
CREATE OR REPLACE FUNCTION device_em.fn_em_block_status(
    p_device  INT,
    p_channel INT,
    p_from    TIMESTAMPTZ,
    p_to      TIMESTAMPTZ
)
RETURNS TABLE (bucket TIMESTAMPTZ, phase VARCHAR(1), status TEXT)
LANGUAGE sql
STABLE
AS $$
    SELECT b.bucket, e.phase,
           CASE WHEN e.source_kind = 'em_sync' AND e.minute_mask = 32767 THEN 'exact'
                WHEN e.source_kind = 'em_sync' AND e.minute_mask IS NULL
                     AND device_em.fn_em_block_proven(e.sample_count, per.s) THEN 'exact'
                WHEN e.bucket IS NOT NULL AND (e.minute_mask IS NULL OR e.source_kind IS DISTINCT FROM 'em_sync')
                    THEN 'legacy'
                WHEN tstzmultirange(tstzrange(b.bucket, b.bucket + INTERVAL '15 min'))
                     - COALESCE((SELECT range_agg(tstzrange(b.bucket + i * INTERVAL '1 min',
                                                            b.bucket + (i + 1) * INTERVAL '1 min'))
                                   FROM generate_series(0, 14) i
                                  WHERE COALESCE(e.minute_mask, 0) & (1 << i) <> 0), '{}'::tstzmultirange)
                     <@ COALESCE((SELECT range_agg(tstzrange(g.gap_from, g.gap_to))
                                    FROM device_em.em_device_gap g
                                   WHERE g.device = p_device AND g.channel = p_channel
                                     AND g.gap_to > b.bucket
                                     AND g.gap_from < b.bucket + INTERVAL '15 min'), '{}'::tstzmultirange)
                     THEN 'not_on_meter'
                ELSE 'partial'
           END
      FROM generate_series(time_bucket(INTERVAL '15 min', p_from), p_to - INTERVAL '1 microsecond',
                           INTERVAL '15 min') AS b(bucket)
     CROSS JOIN (SELECT device_em.fn_em_channel_period(p_device, p_channel) AS s) per
      LEFT JOIN device_em.energy_15min e
        ON e.bucket = b.bucket AND e.device = p_device AND e.channel = p_channel
       AND e.tag = 'total_act_energy'
     ORDER BY 1, 2;
$$;

-- Seals one channel's trimmed old coverage once, outside any write: read first, then a short row update.
CREATE OR REPLACE FUNCTION device_em.fn_em_history_seal(
    p_device  INT,
    p_channel INT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
AS $$
DECLARE
    v_created BIGINT;
    v_floor   TIMESTAMPTZ;
    v_seal    tstzmultirange;
    v_period  INT;
BEGIN
    SELECT s.created INTO v_created
      FROM device_em.sync s
     WHERE s.device = p_device AND s.channel = p_channel
       AND s.recorded IS NOT NULL AND s.history_sealed_at IS NULL;
    IF NOT FOUND THEN
        RETURN FALSE;
    END IF;
    v_floor := device_em.fn_em_coverage_floor(v_created, device_em.fn_stats_retention_horizon());
    v_seal := device_em.fn_em_coverage_seal(p_device, p_channel, v_floor);
    v_period := device_em.fn_em_channel_period(p_device, p_channel);
    -- An old block whose count does not prove every minute reads incomplete; its late minutes are held.
    INSERT INTO device_em.em_incomplete_range
        (device, channel, kind, tag, range_from, range_to, reason)
    SELECT p_device, p_channel, 'missing_records', 'total_act_energy', lower(p), upper(p), 'legacy_partial'
      FROM device_em.energy_15min e
     CROSS JOIN LATERAL unnest(
             tstzmultirange(tstzrange(e.bucket, e.bucket + INTERVAL '15 min'))
             - COALESCE((
                   SELECT range_agg(tstzrange(r.range_from, r.range_to))
                     FROM device_em.em_incomplete_range r
                    WHERE r.device = p_device AND r.channel = p_channel
                      AND r.kind = 'missing_records' AND r.resolved_at IS NULL
                      AND r.range_to > e.bucket AND r.range_from < e.bucket + INTERVAL '15 min'
               ), '{}'::tstzmultirange)
             - COALESCE((
                   SELECT range_agg(tstzrange(g.gap_from, g.gap_to))
                     FROM device_em.em_device_gap g
                    WHERE g.device = p_device AND g.channel = p_channel
                      AND g.gap_to > e.bucket AND g.gap_from < e.bucket + INTERVAL '15 min'
               ), '{}'::tstzmultirange)
         ) AS p
     WHERE e.device = p_device
       AND e.channel = p_channel
       AND e.tag = 'total_act_energy'
       AND e.source_kind = 'em_sync'
       AND e.minute_mask IS NULL
       AND e.bucket < time_bucket(INTERVAL '15 min', device_em.fn_stats_retention_horizon())
       AND NOT device_em.fn_em_block_proven(e.sample_count, v_period)
     ORDER BY 5
    ON CONFLICT DO NOTHING;
    -- Proven blocks are fixed history, so the seal read before the lock stays true.
    UPDATE device_em.sync s
       SET recorded = s.recorded + v_seal,
           history_sealed_at = now()
     WHERE s.device = p_device AND s.channel = p_channel
       AND s.history_sealed_at IS NULL;
    RETURN TRUE;
END;
$$;

-- The hourly check also compares closed days against the meter counter, one channel per call.
CREATE OR REPLACE FUNCTION device_em.fn_em_completeness_check(
    p_device        INT,
    p_channel       INT,
    p_now           TIMESTAMP WITH TIME ZONE,
    p_settle        INTERVAL,
    p_max_span      INTERVAL,
    p_lookback      INTERVAL,
    p_tolerance_pct DOUBLE PRECISION
)
RETURNS TABLE (
    kind        VARCHAR(24),
    tag         VARCHAR(30),
    range_from  TIMESTAMP WITH TIME ZONE,
    range_to    TIMESTAMP WITH TIME ZONE,
    expected_wh DOUBLE PRECISION,
    stored_wh   DOUBLE PRECISION
)
LANGUAGE plpgsql
AS $$
DECLARE
    -- detected_at and resolved_at default to the transaction time.
    v_started TIMESTAMP WITH TIME ZONE := now();
BEGIN
    PERFORM device_em.fn_em_recheck_missing(p_device, p_channel);
    PERFORM device_em.fn_em_scan_missing(
        p_device, p_channel, p_now - p_settle, p_max_span);
    -- The daily counter check replaces the 24-hour status counter check, so one check owns each mismatch row.
    PERFORM device_em.fn_em_history_seal(p_device, p_channel);
    PERFORM device_em.fn_em_counter_day_check(p_device, p_channel, p_tolerance_pct);
    RETURN QUERY
    SELECT r.kind, r.tag, r.range_from, r.range_to, r.expected_wh, r.stored_wh
      FROM device_em.em_incomplete_range r
     WHERE r.device = p_device
       AND r.channel = p_channel
       AND r.resolved_at IS NULL
       AND r.detected_at >= v_started
       AND NOT EXISTS (
           -- A still-missing remainder of a range found earlier is not new.
           SELECT 1
             FROM device_em.em_incomplete_range old
            WHERE old.device = r.device
              AND old.channel = r.channel
              AND old.kind = r.kind
              AND old.resolved_at >= v_started
              AND tstzrange(old.range_from, old.range_to)
                  @> tstzrange(r.range_from, r.range_to)
       )
     ORDER BY r.range_from;
END;
$$;

-- The projection counts what it wrote per source, so the caller needs no second read of the blocks.
DROP FUNCTION IF EXISTS device_em.fn_project_rollup_keys(BIGINT[], BOOLEAN);

CREATE FUNCTION device_em.fn_project_rollup_keys(p_ids BIGINT[], p_missing_only BOOLEAN DEFAULT FALSE)
RETURNS TABLE(completed INT, blocked INT, completed_em_sync INT, completed_live INT)
LANGUAGE plpgsql
SET timescaledb.max_tuples_decompressed_per_dml_transaction TO '0'
AS $$
DECLARE
    v_from TIMESTAMPTZ;
    v_to TIMESTAMPTZ;
    v_expiry BIGINT;
    v_source_available_from TIMESTAMPTZ;
    v_ids BIGINT[];
BEGIN
    LOCK TABLE ONLY device_em.stats IN ROW EXCLUSIVE MODE;
    -- A claim skips rows another writer holds, so it never waits in a lock cycle.
    SELECT array_agg(locked.id ORDER BY locked.id) INTO v_ids FROM (
        SELECT d.id FROM device_em.rollup_dirty d
        WHERE d.id = ANY(p_ids) ORDER BY d.id FOR UPDATE SKIP LOCKED
    ) locked;
    IF v_ids IS NULL THEN RETURN QUERY SELECT 0, 0, 0, 0; RETURN; END IF;
    SELECT min(bucket), max(bucket) INTO v_from, v_to
    FROM device_em.rollup_dirty WHERE id = ANY(v_ids);
    IF v_from IS NULL THEN RETURN QUERY SELECT 0, 0, 0, 0; RETURN; END IF;
    IF v_from <> v_to THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'EM_ROLLUP_MULTIPLE_PERIODS';
    END IF;
    v_to := v_from + INTERVAL '15 min';
    SELECT COALESCE(max(id), 0) INTO v_expiry FROM device_em.stats_expiry
    WHERE range_start < v_to AND range_end > v_from;

    SELECT source_available_from INTO v_source_available_from
    FROM device_em.stats_retention WHERE singleton;

    RETURN QUERY EXECUTE $project$
    WITH claimed AS MATERIALIZED (
        SELECT * FROM device_em.rollup_dirty WHERE id = ANY($1)
    ), facts AS MATERIALIZED (
        SELECT c.*, r.*, e.source_kind AS saved_source, e.source_expiry_id AS saved_expiry,
               e.bucket IS NOT NULL AS saved_exists
        FROM claimed c
        CROSS JOIN LATERAL (
            SELECT b.*
            FROM (
                SELECT array_agg(s.ts) AS ts, array_agg(s.val) AS val,
                       array_agg(s.source) AS source, array_agg(s.sample_period) AS period
                FROM device_em.stats s
                WHERE s.ts >= $2 AND s.ts < $3
                  AND s.device=c.device AND s.tag=c.tag AND s.domain=c.domain
                  AND s.phase IS NOT DISTINCT FROM c.phase
                  AND s.channel IS NOT DISTINCT FROM c.channel
            ) a
            CROSS JOIN LATERAL device_em.fn_rollup_bucket_values(
                a.ts, a.val, a.source, a.period, $2, $3) b
        ) r
        LEFT JOIN device_em.energy_15min e
          ON e.bucket=$2 AND e.device=c.device AND e.tag=c.tag AND e.domain=c.domain
         AND e.phase IS NOT DISTINCT FROM c.phase AND e.channel IS NOT DISTINCT FROM c.channel
    ), decisions AS MATERIALIZED (
        SELECT f.*, CASE
            WHEN sample_count=0 THEN 'missing_input'
            WHEN conflict THEN 'conflicting_input'
            WHEN full_sync THEN NULL
            WHEN NOT saved_exists AND $4=0 THEN NULL
            WHEN saved_source IS NULL AND saved_expiry IS NULL AND $4=0
                 AND bucket >= $6 AND single_source THEN NULL
            WHEN saved_expiry=$4 AND saved_source=input_source THEN NULL
            ELSE 'incomplete_history'
        END AS reason
        FROM facts f WHERE NOT $5 OR NOT f.saved_exists
    ), saved AS (
        INSERT INTO device_em.energy_15min
            (bucket, device, tag, domain, phase, channel,
             sum_val, sample_count, min_val, max_val, source_kind, source_expiry_id, minute_mask, minute_vals)
        SELECT bucket, device, tag, domain, phase, channel,
               sum_val, sample_count, min_val, max_val, input_source, $4, minute_mask,
               CASE WHEN device_em.fn_em_keeps_minute_vals(tag) THEN minute_vals END
        FROM decisions WHERE reason IS NULL
        ORDER BY bucket, device, tag, domain, phase, channel
        ON CONFLICT (bucket, device, tag, domain, phase, channel) DO UPDATE
        SET sum_val=EXCLUDED.sum_val, sample_count=EXCLUDED.sample_count,
            min_val=EXCLUDED.min_val, max_val=EXCLUDED.max_val,
            source_kind=EXCLUDED.source_kind, source_expiry_id=EXCLUDED.source_expiry_id,
            minute_mask=EXCLUDED.minute_mask, minute_vals=EXCLUDED.minute_vals
        -- A build that saw fewer raw records than the stored block is older; the writer already built the newer one.
        WHERE device_em.energy_15min.source_kind IS DISTINCT FROM 'em_sync'
           OR (EXCLUDED.source_kind = 'em_sync'
               AND EXCLUDED.sample_count >= device_em.energy_15min.sample_count)
        RETURNING 1
    ), held AS (
        UPDATE device_em.rollup_dirty d
        SET blocked_at=clock_timestamp(), blocked_reason=c.reason
        FROM decisions c WHERE d.id=c.id AND c.reason IS NOT NULL
        RETURNING 1
    ), done AS (
        DELETE FROM device_em.rollup_dirty d USING decisions c
        WHERE d.id=c.id AND c.reason IS NULL RETURNING c.input_source
    )
    SELECT (SELECT count(*)::int FROM done), (SELECT count(*)::int FROM held),
           (SELECT count(*)::int FROM done WHERE input_source = 'em_sync'),
           (SELECT count(*)::int FROM done WHERE input_source = 'live')
    FROM (SELECT count(*) FROM saved) ensure_saved
    $project$ USING v_ids, v_from, v_to, v_expiry, p_missing_only, v_source_available_from;
END;
$$;

-- A record older than the raw window is merged once into its block under the minute mask, or held, so all meter history is kept.
CREATE OR REPLACE FUNCTION device_em.fn_append_stats_synced_batch_v6(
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
    v_new_created BIGINT[];
    v_written     tstzmultirange[];
    v_touched     tstzmultirange[];
    v_count       BIGINT;
BEGIN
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
               array_agg(l.recorded ORDER BY l.device, l.channel)
          INTO v_dev, v_ch, v_created, v_rec
          FROM (
              SELECT s.device, s.channel, s.created, s.recorded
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

    WITH chan AS (
        SELECT c.device, c.channel, c.created, c.recorded,
               device_em.fn_em_channel_period(c.device, c.channel) AS period
          FROM unnest(v_dev, v_ch, v_created, v_rec)
               AS c(device, channel, created, recorded)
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
               row_number() OVER w AS rn,
               u.val IS NOT DISTINCT FROM first_value(u.val) OVER w
               AND u.period IS NOT DISTINCT FROM first_value(u.period) OVER w AS same,
               -- One id per stored block and per record, so each is looked up once, never per row.
               dense_rank() OVER (ORDER BY u.device, u.tag, u.domain, u.phase, u.channel,
                                  time_bucket(INTERVAL '15 min', to_timestamp(u._ts))) AS key_id,
               dense_rank() OVER (ORDER BY u.device, u.channel, u._ts, u.period) AS rec_id,
               dense_rank() OVER (ORDER BY u.device, u.channel,
                                  time_bucket(INTERVAL '15 min', to_timestamp(u._ts))) AS cell_id
          FROM unnest(p_device, p_tag, p_domain, p_phase, p_channel, p_ts, p_val, p_period)
               AS u(device, tag, domain, phase, channel, _ts, val, period)
        WINDOW w AS (PARTITION BY u.device, u.tag, u.domain, u.phase, u.channel, u._ts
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
    blockinfo AS MATERIALIZED (
        -- Each stored block once, by its unique key: whether the rollup still computes it, else its stored row.
        SELECT k.key_id, k.old, COALESCE(q.queued, FALSE) AS queued,
               e.bucket IS NOT NULL AS has_row, e.source_kind, e.minute_mask, e.minute_vals, e.sample_count
          FROM (SELECT DISTINCT ON (b.key_id) b.key_id, b.bucket, b.device, b.tag, b.domain, b.phase, b.channel, b.old
                  FROM batch b
                 ORDER BY b.key_id) k
          LEFT JOIN LATERAL (
              SELECT TRUE AS queued
                FROM device_em.rollup_dirty r
               WHERE k.old
                 AND r.bucket = k.bucket AND r.device = k.device AND r.tag = k.tag AND r.domain = k.domain
                 AND r.phase IS NOT DISTINCT FROM k.phase
                 AND r.channel IS NOT DISTINCT FROM k.channel
                 AND r.blocked_at IS NULL
                 AND r.abandoned_at IS NULL
               LIMIT 1
          ) q ON TRUE
          LEFT JOIN LATERAL (
              SELECT e.bucket, e.source_kind, e.minute_mask, e.minute_vals, e.sample_count
                FROM device_em.energy_15min e
               WHERE k.old AND q.queued IS NULL
                 AND e.bucket = k.bucket AND e.device = k.device AND e.tag = k.tag AND e.domain = k.domain
                 AND e.phase IS NOT DISTINCT FROM k.phase
                 AND e.channel IS NOT DISTINCT FROM k.channel
               LIMIT 1
          ) e ON TRUE
    ),
    blockarr AS MATERIALIZED (
        -- The same by key id, as arrays; a row reads its block by position.
        SELECT array_agg(bi.queued ORDER BY bi.key_id) AS queued,
               array_agg(bi.has_row ORDER BY bi.key_id) AS has_row,
               array_agg(bi.source_kind ORDER BY bi.key_id) AS source_kind,
               array_agg(bi.minute_mask ORDER BY bi.key_id) AS minute_mask,
               array_agg(bi.sample_count ORDER BY bi.key_id) AS sample_count,
               array_agg(bi.minute_vals IS NOT NULL ORDER BY bi.key_id) AS has_vals,
               array_agg(COALESCE(bi.minute_vals, array_fill(NULL::REAL, ARRAY[15])) ORDER BY bi.key_id) AS vals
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
           AND (b.old OR cl.cov_any[b.cell_id] & device_em.fn_em_minute_bits(b.ts, b.period, b.bucket) <> 0)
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
               cl.cov_any[b.cell_id] & device_em.fn_em_minute_bits(b.ts, b.period, b.bucket) <> 0 AS meets_stored,
               CASE WHEN b.val IS NULL OR b.val IN ('NaN'::real, 'Infinity'::real, '-Infinity'::real)
                        THEN 'not_finite'
                    WHEN b.period IS NULL OR b.period % 60 <> 0
                         OR EXTRACT(EPOCH FROM b.ts - b.bucket)::BIGINT % 60 <> 0
                         OR b.ts + make_interval(secs => b.period) > b.bucket + INTERVAL '15 min'
                        THEN 'unaligned'
               END AS bad,
               device_em.fn_em_minute_bits(b.ts, b.period, b.bucket) AS bits,
               ba.has_row[b.key_id] AS has_row,
               ba.has_row[b.key_id] AND ba.source_kind[b.key_id] IS DISTINCT FROM 'em_sync' AS live,
               CASE WHEN NOT ba.has_row[b.key_id] THEN 0
                    WHEN ba.minute_mask[b.key_id] IS NOT NULL THEN ba.minute_mask[b.key_id]
                    WHEN device_em.fn_em_block_proven(ba.sample_count[b.key_id], c.period) THEN 32767
               END AS stored_mask,
               ba.has_row[b.key_id] AND ba.source_kind[b.key_id] = 'em_sync' AND ba.minute_mask[b.key_id] IS NULL
                   AND NOT device_em.fn_em_block_proven(ba.sample_count[b.key_id], c.period) AS legacy_part,
               ba.has_vals[b.key_id] AS has_vals,
               ba.vals[b.key_id][floor(EXTRACT(EPOCH FROM b.ts - b.bucket) / 60)::INT + 1] AS slot_val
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
    weighed AS MATERIALIZED (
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
    ranked AS MATERIALIZED (
        SELECT w.*,
               COALESCE(bit_or(CASE WHEN w.pre = 'new' THEN w.bits END) OVER (
                   PARTITION BY w.device, w.tag, w.domain, w.phase, w.channel, w.bucket
                   ORDER BY w.ts, w.rn ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS earlier
          FROM weighed w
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
                                      PARTITION BY r.device, r.tag, r.domain, r.phase, r.channel, r.bucket) = 32767
                             THEN 'merge' ELSE 'live_block' END
                    ELSE 'merge'
               END AS action
          FROM ranked r
    ),
    settled AS MATERIALIZED (
        -- A record whose energy value differs from the stored minute is one second record: all its values are held.
        SELECT d.device, d.tag, d.domain, d.phase, d.channel, d.ts, d.val, d.period, d.span, d.bucket,
               d.rn, d.raw_tier,
               CASE WHEN bool_or(device_em.fn_em_keeps_minute_vals(d.tag) AND d.action = 'conflict') OVER (
                             PARTITION BY d.device, d.channel, d.ts, d.period, d.rn)
                         AND d.action IN ('raw', 'merge', 'dup', 'copy')
                    THEN 'conflict' ELSE d.action END AS action
          FROM decided d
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
        SELECT k.bucket, k.device, k.tag, k.domain, k.phase, k.channel, b.*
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
               bool_or(f.raw_tier) AS raw_tier
          FROM final f
         GROUP BY f.device, f.channel, f.ts, f.span
    ),
    added AS (
        SELECT r.device, r.channel,
               range_agg(r.span) FILTER (WHERE r.kept) AS span,
               range_agg(r.span) FILTER (WHERE r.kept AND r.written) AS written,
               range_agg(r.span) FILTER (WHERE NOT r.kept AND r.held) AS held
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
    mark AS MATERIALIZED (
        SELECT v.device, v.channel, v.created AS old_created, v.recorded, v.written, v.touched,
               CASE WHEN v.created IS NULL THEN NULL
                    ELSE GREATEST(v.created, COALESCE((
                        SELECT floor(EXTRACT(EPOCH FROM upper(p)))::BIGINT
                          FROM unnest(v.recorded + v.held
                                   + device_em.fn_em_held_spans(v.device, v.channel, to_timestamp(v.created))
                                   + COALESCE((
                                   SELECT range_agg(tstzrange(g.gap_from, g.gap_to))
                                     FROM device_em.em_device_gap g
                                    WHERE g.device = v.device
                                      AND g.channel = v.channel
                                      AND g.gap_to > to_timestamp(v.created)
                               ), '{}'::tstzmultirange)) AS p
                         WHERE p @> to_timestamp(v.created)
                   ), v.created))
               END AS created
          FROM cov v
    ),
    dirty AS (
        INSERT INTO device_em.rollup_dirty
            (bucket, device, tag, domain, phase, channel, ready_at)
        SELECT k.bucket, k.device, k.tag, k.domain, k.phase, k.channel,
               CASE
                   WHEN k.bucket + INTERVAL '15 min' <= to_timestamp(m.created)
                       THEN now()
                   WHEN k.bucket + INTERVAL '15 min' > now()
                       THEN k.bucket + INTERVAL '15 min'
                            + make_interval(secs => p_close_grace_ms / 1000.0)
                   ELSE now() + make_interval(secs => p_late_debounce_ms / 1000.0)
               END
          FROM (
              SELECT DISTINCT
                     time_bucket(INTERVAL '15 min', i.ts) AS bucket,
                     i.device, i.tag, i.domain, i.phase, i.channel
                FROM ins i
          ) k
          JOIN mark m
            ON m.device = k.device
           AND m.channel = k.channel
         ORDER BY 1, 2, 3, 4, 5, 6
        ON CONFLICT (bucket, device, tag, domain, phase, channel)
            DO UPDATE SET last_dirty = now(),
                          ready_at = LEAST(device_em.rollup_dirty.ready_at,
                                           EXCLUDED.ready_at)
            -- A due or earlier key changes nothing; a held key is released.
            WHERE device_em.rollup_dirty.blocked_at IS NOT NULL
               OR device_em.rollup_dirty.ready_at > EXCLUDED.ready_at
        RETURNING 1
    ),
    upd AS (
        -- Coverage is kept whole: it is what stops a re-pull from merging a minute twice.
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
    SELECT (SELECT count(*) FROM final f WHERE f.result IN ('raw', 'merge')),
           array_agg(m.created ORDER BY m.device, m.channel),
           array_agg(m.written ORDER BY m.device, m.channel),
           array_agg(m.touched ORDER BY m.device, m.channel)
      INTO v_count, v_new_created, v_written, v_touched
      FROM mark m
     CROSS JOIN (SELECT count(*) FROM dirty) ensure_dirty_exec
     CROSS JOIN (SELECT count(*) FROM held) ensure_held_exec
     CROSS JOIN (SELECT count(*) FROM upd) ensure_upd_exec;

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

    -- Blocks the watermark crossed are due now; merged blocks have no keys, so the walk starts at the raw horizon.
    UPDATE device_em.rollup_dirty d
       SET ready_at = now()
     WHERE d.id IN (
         SELECT k.id
           FROM unnest(v_dev, v_ch, v_created, v_new_created)
                AS c(device, channel, old_created, created)
          CROSS JOIN LATERAL generate_series(
              time_bucket(INTERVAL '15 min', GREATEST(
                  to_timestamp(c.old_created), COALESCE(v_horizon, '-infinity'))),
              to_timestamp(c.created) - INTERVAL '15 min',
              INTERVAL '15 min'
          ) AS b(bucket)
          CROSS JOIN LATERAL (
              SELECT r.id
                FROM device_em.rollup_dirty r
               WHERE r.bucket = b.bucket
                 AND r.device = c.device
                 AND r.channel = c.channel
                 AND r.blocked_at IS NULL
                 AND r.ready_at > now()
                 FOR UPDATE SKIP LOCKED
          ) k
          WHERE c.created > c.old_created
     );
    RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION device_em.fn_rollup_pull_pause_stats(p_limit BIGINT DEFAULT NULL)
RETURNS TABLE (dirty_count BIGINT, oldest_age_seconds DOUBLE PRECISION)
LANGUAGE sql
STABLE
AS $$
    SELECT (SELECT count(*)
              FROM (SELECT 1
                      FROM device_em.rollup_dirty d
                     WHERE d.blocked_at IS NULL
                       AND d.ready_at <= now()
                     LIMIT p_limit) due)::BIGINT,
           COALESCE(EXTRACT(EPOCH FROM now() - (
               SELECT min(d.ready_at)
                 FROM device_em.rollup_dirty d
                WHERE d.blocked_at IS NULL
                  AND d.ready_at <= now()
           )), 0)::DOUBLE PRECISION;
$$;

-- Pull starts are the stored watermark again, so a meter is asked for its whole history.
CREATE OR REPLACE FUNCTION device_em.fn_synced(
    p_device INT,
    p_created BIGINT,
    p_channel INT
)
RETURNS TABLE (created BIGINT)
LANGUAGE sql
AS
$$
    INSERT INTO device_em.sync (device, created, channel)
    VALUES (p_device, p_created, p_channel)
    ON CONFLICT (device, channel)
    DO UPDATE SET created = GREATEST(device_em.sync.created, EXCLUDED.created)
    RETURNING device_em.sync.created;
$$;

CREATE OR REPLACE FUNCTION device_em.fn_last_sync(
    p_device INT,
    p_channel INT
)
    RETURNS table (created BIGINT)
AS
$$
    BEGIN
        IF (p_channel = -1) THEN
            RETURN QUERY (
                SELECT * FROM (
                    SELECT MAX(s.created) AS created FROM device_em.sync AS s WHERE s.device = p_device
                ) AS t WHERE t.created IS NOT NULL
            );
        ELSE
            RETURN QUERY (
                SELECT * FROM (
                    SELECT MAX(s.created) AS created FROM device_em.sync AS s WHERE s.device = p_device AND s.channel = p_channel
                ) AS t WHERE t.created IS NOT NULL
            );
        END IF;
    END;
$$
LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION device_em.fn_last_sync_batch(
    p_devices INT[]
)
    RETURNS TABLE (device INT, channel INT, created BIGINT)
AS
$$
    SELECT s.device, s.channel, MAX(s.created) AS created
      FROM device_em.sync AS s
     WHERE s.device = ANY(p_devices)
       AND s.created IS NOT NULL
     GROUP BY s.device, s.channel;
$$
LANGUAGE sql STABLE;

-- A pull asks only for the time between the bookmark and the next stored record.
CREATE OR REPLACE FUNCTION device_em.fn_em_sync_positions(p_devices INT[])
RETURNS TABLE (
    device      INT,
    channel     INT,
    created     BIGINT,
    next_stored BIGINT
)
LANGUAGE sql
STABLE
AS $$
    SELECT s.device, s.channel, s.created,
           CASE WHEN s.recorded IS NOT NULL THEN (
               SELECT EXTRACT(EPOCH FROM min(lower(p)))::BIGINT
                 FROM unnest(s.recorded) AS p
                WHERE lower(p) > to_timestamp(s.created)
                  AND lower(p) < to_timestamp(s.created) + INTERVAL '1 day'
           ) ELSE (
               SELECT EXTRACT(EPOCH FROM min(st.ts))::BIGINT
                 FROM device_em.stats st
                WHERE st.device = s.device
                  AND st.channel = s.channel
                  AND st.tag = 'total_act_energy'
                  AND st.source = 'em_sync'
                  AND st.ts > to_timestamp(s.created)
                  AND st.ts < to_timestamp(s.created) + INTERVAL '1 day'
           ) END
      FROM device_em.sync s
     WHERE s.device = ANY(p_devices)
       AND s.channel IS NOT NULL
       AND s.created IS NOT NULL
     ORDER BY s.device, s.channel;
$$;

-- A new name, not an overload: the procedure bridge keeps one definition per name.
CREATE OR REPLACE FUNCTION device_em.fn_em_incomplete_ranges_v2(
    p_devices INT[],
    p_from    TIMESTAMP WITH TIME ZONE,
    p_to      TIMESTAMP WITH TIME ZONE,
    p_limit   INT
)
RETURNS TABLE (
    device      INT,
    channel     INT,
    kind        VARCHAR(24),
    tag         VARCHAR(30),
    range_from  TIMESTAMP WITH TIME ZONE,
    range_to    TIMESTAMP WITH TIME ZONE,
    expected_wh DOUBLE PRECISION,
    stored_wh   DOUBLE PRECISION,
    total_count BIGINT
)
LANGUAGE sql
STABLE
AS $$
    SELECT r.device, r.channel, r.kind, r.tag, r.range_from, r.range_to,
           r.expected_wh, r.stored_wh, count(*) OVER () AS total_count
      FROM device_em.em_incomplete_range r
     WHERE r.device = ANY(p_devices)
       AND r.resolved_at IS NULL
       AND r.range_from < p_to
       AND r.range_to > p_from
     ORDER BY r.device, r.range_from
     -- A NULL limit means every row; GREATEST alone would turn NULL into 0.
     LIMIT CASE WHEN p_limit IS NULL THEN NULL ELSE GREATEST(p_limit, 0) END;
$$;

-- Counter mismatch reasons this check owns; the 20175 counter check is retired in favour of it.
CREATE OR REPLACE FUNCTION device_em.fn_em_counter_day_reason(p_reason VARCHAR(32))
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
    SELECT p_reason IS NULL OR p_reason IN ('minutes_over', 'minutes_short', 'minutes_missing');
$$;

-- One UTC day of one channel, per energy tag: counter energy (rises, breaks bridged by stored minutes) against
-- the stored minutes. Returns 'waiting' while the counter energy of the day cannot be known yet.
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

-- Each closed UTC day once, a few per call; a day whose counter is not known yet waits up to two days.
CREATE OR REPLACE FUNCTION device_em.fn_em_counter_day_check(
    p_device        INT,
    p_channel       INT,
    p_tolerance_pct DOUBLE PRECISION
)
RETURNS VOID
LANGUAGE plpgsql
AS $$
DECLARE
    -- Days per call, and how long a day without its counter readings may hold the check back.
    c_days_per_call CONSTANT INT := 3;
    c_wait          CONSTANT INTERVAL := INTERVAL '2 days';
    v_day    TIMESTAMPTZ;
    v_days   INT := 0;
    v_status TEXT;
    v_open   RECORD;
BEGIN
    -- The counter readings come with their own migration; without them there is nothing to compare.
    IF to_regclass('device_em.em_counter_reading') IS NULL THEN
        RETURN;
    END IF;
    SELECT COALESCE(s.counter_day_checked_to, (
               SELECT date_trunc('day', min(r.bucket), 'UTC')
                 FROM device_em.em_counter_reading r
                WHERE r.device = p_device AND r.channel = p_channel))
      INTO v_day
      FROM device_em.em_completeness_state s
     WHERE s.device = p_device AND s.channel = p_channel
       FOR UPDATE;
    IF v_day IS NULL THEN
        RETURN;
    END IF;
    -- A day is closed an hour after it ends, so its last minutes have had time to arrive.
    WHILE v_day + INTERVAL '1 day' <= now() - INTERVAL '1 hour' AND v_days < c_days_per_call LOOP
        v_status := device_em.fn_em_counter_day_compare(
            p_device, p_channel, v_day, v_day + INTERVAL '1 day', p_tolerance_pct);
        EXIT WHEN v_status = 'waiting' AND v_day + INTERVAL '1 day' + c_wait > now();
        v_day := v_day + INTERVAL '1 day';
        v_days := v_days + 1;
    END LOOP;
    UPDATE device_em.em_completeness_state
       SET counter_day_checked_to = v_day
     WHERE device = p_device AND channel = p_channel;
    FOR v_open IN
        SELECT DISTINCT date_trunc('day', r.range_from, 'UTC') AS day
          FROM device_em.em_incomplete_range r
         WHERE r.device = p_device AND r.channel = p_channel
           AND r.kind = 'counter_mismatch' AND r.resolved_at IS NULL
           AND r.reason IN ('minutes_over', 'minutes_short', 'minutes_missing')
           AND r.range_from < v_day
         ORDER BY 1
         LIMIT c_days_per_call
    LOOP
        PERFORM device_em.fn_em_counter_day_compare(
            p_device, p_channel, v_open.day, v_open.day + INTERVAL '1 day', p_tolerance_pct);
    END LOOP;
END;
$$;

-- Channels whose settled missing time the meter has not been asked about since it was found, or for a day.
CREATE OR REPLACE FUNCTION device_em.fn_em_meter_check_due(p_devices INT[])
RETURNS TABLE (device INT, channel INT)
LANGUAGE sql
STABLE
AS $$
    SELECT DISTINCT r.device, r.channel
      FROM device_em.em_incomplete_range r
      LEFT JOIN device_em.em_completeness_state s
        ON s.device = r.device AND s.channel = r.channel
     WHERE r.device = ANY(p_devices)
       AND r.kind = 'missing_records'
       AND r.resolved_at IS NULL
       AND r.reason IS DISTINCT FROM 'not_on_meter'
       AND r.range_to < now() - INTERVAL '1 hour'
       AND (s.meter_checked_at IS NULL
            OR s.meter_checked_at < now() - INTERVAL '1 day'
            OR r.detected_at > s.meter_checked_at)
     ORDER BY 1, 2;
$$;

-- The meter's complete list of held time (GetRecords) proves only the gaps between its blocks, and the time
-- before its oldest block; time after its newest block may still be written, so it is never marked.
CREATE OR REPLACE FUNCTION device_em.fn_em_meter_holds(
    p_device   INT,
    p_channel  INT,
    p_from     BIGINT[],
    p_to       BIGINT[],
    p_complete BOOLEAN
)
RETURNS INT
LANGUAGE plpgsql
AS $$
DECLARE
    v_held   tstzmultirange;
    v_gone   tstzmultirange;
    v_rows   BIGINT[];
    v_marked INT := 0;
BEGIN
    IF cardinality(p_from) IS DISTINCT FROM cardinality(p_to)
       OR EXISTS (SELECT 1 FROM unnest(p_from, p_to) AS u(f, t) WHERE u.t <= u.f) THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'EM_METER_RECORDS_INVALID';
    END IF;
    SELECT range_agg(tstzrange(to_timestamp(u.f), to_timestamp(u.t)))
      INTO v_held
      FROM unnest(p_from, p_to) AS u(f, t);
    IF p_complete AND v_held IS NOT NULL THEN
        v_gone := tstzmultirange(tstzrange(NULL, upper(v_held))) - v_held;
        -- Open missing time the meter proves gone, merged once over every open row it touches.
        WITH touched AS MATERIALIZED (
            SELECT r.id, r.tag, r.reason, tstzmultirange(tstzrange(r.range_from, r.range_to)) AS span
              FROM device_em.em_incomplete_range r
             WHERE r.device = p_device AND r.channel = p_channel
               AND r.kind = 'missing_records' AND r.resolved_at IS NULL
               AND r.reason IS DISTINCT FROM 'not_on_meter'
               AND tstzmultirange(tstzrange(r.range_from, r.range_to)) && v_gone
               FOR UPDATE
        ), closed AS (
            UPDATE device_em.em_incomplete_range r
               SET resolved_at = now()
              FROM touched t
             WHERE r.id = t.id
            RETURNING r.id
        )
        SELECT array_agg(c.id) INTO v_rows FROM closed c;
        IF v_rows IS NOT NULL THEN
            -- Kept time per tag, one reason per piece (the strongest of the rows it came from); gone time is not_on_meter.
            INSERT INTO device_em.em_incomplete_range
                (device, channel, kind, tag, range_from, range_to, reason)
            SELECT p_device, p_channel, 'missing_records', x.tag, lower(x.piece), upper(x.piece), x.reason
              FROM (
                  SELECT k.tag, p.piece,
                         (SELECT r.reason FROM device_em.em_incomplete_range r
                           WHERE r.id = ANY(v_rows) AND r.tag = k.tag
                             AND tstzrange(r.range_from, r.range_to) && p.piece
                           ORDER BY CASE r.reason WHEN 'legacy_partial' THEN 0 ELSE 1 END
                           LIMIT 1) AS reason
                    FROM (SELECT r.tag, range_agg(tstzrange(r.range_from, r.range_to)) - v_gone AS kept
                            FROM device_em.em_incomplete_range r
                           WHERE r.id = ANY(v_rows)
                           GROUP BY r.tag) k
                   CROSS JOIN LATERAL unnest(k.kept) AS p(piece)
                  UNION ALL
                  SELECT g.tag, p.piece, 'not_on_meter'
                    FROM (SELECT r.tag, range_agg(tstzrange(r.range_from, r.range_to)) * v_gone AS gone
                            FROM device_em.em_incomplete_range r
                           WHERE r.id = ANY(v_rows)
                           GROUP BY r.tag) g
                   CROSS JOIN LATERAL unnest(g.gone) AS p(piece)
              ) x
             ORDER BY 4
            -- An open row already starting there is extended, never dropped.
            ON CONFLICT (device, channel, kind, tag, range_from) WHERE resolved_at IS NULL
            DO UPDATE SET range_to = GREATEST(device_em.em_incomplete_range.range_to, EXCLUDED.range_to);
            v_marked := cardinality(v_rows);
        END IF;
    END IF;
    INSERT INTO device_em.em_completeness_state (device, channel, scanned_to, meter_checked_at)
    SELECT p_device, p_channel, to_timestamp(s.created), now()
      FROM device_em.sync s
     WHERE s.device = p_device AND s.channel = p_channel AND s.created IS NOT NULL
    -- A new state row starts the minute scan at the watermark, never past unscanned time.
    ON CONFLICT (device, channel) DO UPDATE SET meter_checked_at = now();
    UPDATE device_em.em_completeness_state
       SET meter_checked_at = now()
     WHERE device = p_device AND channel = p_channel;
    RETURN v_marked;
END;
$$;

-- Batch writer for the status path: a step keeps its earliest reading by meter time, whatever the arrival order.
CREATE OR REPLACE FUNCTION device_em.fn_em_counter_reading_push(
    p_device      INT[],
    p_channel     SMALLINT[],
    p_meter_id    VARCHAR(50)[],
    p_meter_ts    DOUBLE PRECISION[],
    p_received_at DOUBLE PRECISION[],
    p_act_wh      DOUBLE PRECISION[],
    p_act_ret_wh  DOUBLE PRECISION[]
)
RETURNS INT
LANGUAGE sql
AS $$
    WITH written AS (
        INSERT INTO device_em.em_counter_reading AS r
            (bucket, device, channel, meter_id, meter_ts, received_at,
             act_wh, act_ret_wh)
        SELECT DISTINCT ON (u.device, u.channel, b.bucket)
               b.bucket, u.device, u.channel, u.meter_id,
               to_timestamp(u.meter_ts), to_timestamp(u.received_at),
               u.act_wh, u.act_ret_wh
          FROM unnest(p_device, p_channel, p_meter_id, p_meter_ts,
                      p_received_at, p_act_wh, p_act_ret_wh)
               AS u(device, channel, meter_id, meter_ts, received_at,
                    act_wh, act_ret_wh)
         CROSS JOIN LATERAL (
             SELECT date_bin(INTERVAL '15 minutes', to_timestamp(u.meter_ts),
                             TIMESTAMPTZ '2000-01-01 00:00:00+00') AS bucket
         ) b
         WHERE u.act_wh IS NOT NULL OR u.act_ret_wh IS NOT NULL
         ORDER BY u.device, u.channel, b.bucket, u.meter_ts
        ON CONFLICT (device, channel, bucket) DO UPDATE
           SET meter_id = EXCLUDED.meter_id,
               meter_ts = EXCLUDED.meter_ts,
               received_at = EXCLUDED.received_at,
               act_wh = EXCLUDED.act_wh,
               act_ret_wh = EXCLUDED.act_ret_wh
         WHERE EXCLUDED.meter_ts < r.meter_ts
        RETURNING 1
    )
    SELECT count(*)::INT FROM written;
$$;

-- A fall or a meter change is a break whose energy comes from the minutes, never the counter; gap_s and peak_block_wh bound what the minutes may lack.
CREATE OR REPLACE FUNCTION device_em.fn_em_counter_summary(
    p_devices INT[],
    p_from    TIMESTAMP WITH TIME ZONE,
    p_to      TIMESTAMP WITH TIME ZONE
)
RETURNS TABLE (
    device        INT,
    channel       INT,
    tag           VARCHAR(30),
    first_ts      TIMESTAMP WITH TIME ZONE,
    first_wh      DOUBLE PRECISION,
    last_ts       TIMESTAMP WITH TIME ZONE,
    last_wh       DOUBLE PRECISION,
    rise_wh       DOUBLE PRECISION,
    break_from    TIMESTAMP WITH TIME ZONE[],
    break_to      TIMESTAMP WITH TIME ZONE[],
    gap_s         DOUBLE PRECISION,
    peak_block_wh DOUBLE PRECISION
)
LANGUAGE sql
STABLE
AS $$
    WITH readings AS (
        SELECT r.device, r.channel::INT AS channel, v.tag, r.meter_id,
               r.meter_ts, v.wh
          FROM device_em.em_counter_reading r
         CROSS JOIN LATERAL (
             VALUES ('total_act_energy'::VARCHAR(30), r.act_wh),
                    ('total_act_ret_energy'::VARCHAR(30), r.act_ret_wh)
         ) AS v(tag, wh)
         WHERE r.device = ANY(p_devices)
           AND r.bucket >= date_bin(INTERVAL '15 minutes', p_from,
                                    TIMESTAMPTZ '2000-01-01 00:00:00+00')
           AND r.bucket <= p_to
           AND r.meter_ts >= p_from
           AND r.meter_ts <= p_to
           AND v.wh IS NOT NULL
    ), steps AS (
        SELECT rd.device, rd.channel, rd.tag, rd.meter_ts, rd.wh,
               lag(rd.meter_ts) OVER w AS prev_ts,
               rd.wh - lag(rd.wh) OVER w AS rise,
               lag(rd.meter_id) OVER w IS DISTINCT FROM rd.meter_id AS swapped
          FROM readings rd
        WINDOW w AS (PARTITION BY rd.device, rd.channel, rd.tag ORDER BY rd.meter_ts)
    ), marked AS (
        SELECT st.*,
               st.prev_ts IS NOT NULL AND (st.rise < 0 OR st.swapped) AS is_break
          FROM steps st
    ), summary AS (
        SELECT m.device, m.channel, m.tag,
               min(m.meter_ts) AS first_ts,
               (array_agg(m.wh ORDER BY m.meter_ts))[1] AS first_wh,
               max(m.meter_ts) AS last_ts,
               (array_agg(m.wh ORDER BY m.meter_ts DESC))[1] AS last_wh,
               COALESCE(sum(m.rise) FILTER (
                   WHERE m.prev_ts IS NOT NULL AND NOT m.is_break), 0) AS rise_wh,
               COALESCE(array_agg(m.prev_ts ORDER BY m.meter_ts)
                   FILTER (WHERE m.is_break), '{}') AS break_from,
               COALESCE(array_agg(m.meter_ts ORDER BY m.meter_ts)
                   FILTER (WHERE m.is_break), '{}') AS break_to
          FROM marked m
         GROUP BY m.device, m.channel, m.tag
    )
    SELECT s.device, s.channel, s.tag, s.first_ts, s.first_wh, s.last_ts,
           s.last_wh, s.rise_wh, s.break_from, s.break_to,
           COALESCE((
               SELECT sum(EXTRACT(EPOCH FROM upper(piece) - lower(piece)))::DOUBLE PRECISION
                 FROM unnest((
                     SELECT range_agg(tstzrange(GREATEST(g.gap_from, p_from),
                                                LEAST(g.gap_to, p_to)))
                       FROM device_em.em_device_gap g
                      WHERE g.device = s.device
                        AND g.channel = s.channel
                        AND g.gap_to > p_from
                        AND g.gap_from < p_to
                 )) AS piece
           ), 0),
           COALESCE((
               SELECT max(b.wh)
                 FROM (
                     SELECT sum(e.sum_val) AS wh
                       FROM device_em.energy_15min e
                      WHERE e.device = s.device
                        AND e.channel = s.channel
                        AND e.tag = s.tag
                        AND e.bucket >= p_from
                        AND e.bucket < p_to
                      GROUP BY e.bucket
                 ) b
           ), 0)
      FROM summary s
     ORDER BY s.device, s.channel, s.tag;
$$;

-- Blocks only when no minute record touches the span, so minutes are never mixed with a coarser guess; uncertainty_wh is the energy on the smaller side of each cut, the most proration can misplace.
CREATE OR REPLACE FUNCTION device_em.fn_em_span_energy(
    p_device      INT,
    p_channel     INT,
    p_tag         VARCHAR(30),
    p_from        TIMESTAMP WITH TIME ZONE,
    p_to          TIMESTAMP WITH TIME ZONE,
    OUT wh           DOUBLE PRECISION,
    OUT uncertainty_wh DOUBLE PRECISION
)
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    -- A cut block may place at most one minute by assumption: the meter's own resolution.
    c_max_cut_s   CONSTANT DOUBLE PRECISION := 60;
    v_first_block TIMESTAMP WITH TIME ZONE;
    v_blocks      INT;
    v_stored      INT;
    v_cut_s       DOUBLE PRECISION;
BEGIN
    IF p_to <= p_from THEN
        wh := 0;
        uncertainty_wh := 0;
        RETURN;
    END IF;
    IF tstzmultirange(tstzrange(p_from, p_to))
       <@ device_em.fn_em_record_coverage(p_device, p_channel, p_from, p_to) THEN
        SELECT COALESCE(sum(r.val * r.overlap_s / r.period_s), 0),
               COALESCE(sum(r.val * LEAST(r.overlap_s, r.period_s - r.overlap_s)
                            / r.period_s), 0)
          INTO wh, uncertainty_wh
          FROM (
              SELECT st.val::DOUBLE PRECISION AS val,
                     st.sample_period::DOUBLE PRECISION AS period_s,
                     EXTRACT(EPOCH FROM
                         LEAST(p_to, st.ts + make_interval(secs => st.sample_period))
                         - GREATEST(p_from, st.ts))::DOUBLE PRECISION AS overlap_s
                FROM device_em.stats st
               WHERE st.device = p_device
                 AND st.channel = p_channel
                 AND st.tag = p_tag
                 AND st.source = 'em_sync'
                 AND st.sample_period > 0
                 AND st.ts >= p_from - INTERVAL '1 hour'
                 AND st.ts < p_to
                 AND st.ts + make_interval(secs => st.sample_period) > p_from
          ) r;
        RETURN;
    END IF;
    IF EXISTS (
        SELECT 1
          FROM device_em.stats st
         WHERE st.device = p_device
           AND st.channel = p_channel
           AND st.tag = 'total_act_energy'
           AND st.source = 'em_sync'
           AND st.sample_period > 0
           AND st.ts >= p_from - INTERVAL '1 hour'
           AND st.ts < p_to
           AND st.ts + make_interval(secs => st.sample_period) > p_from
    ) OR EXISTS (
        SELECT 1
          FROM device_em.em_incomplete_range ir
         WHERE ir.device = p_device
           AND ir.channel = p_channel
           AND ir.resolved_at IS NULL
           AND ir.range_from < p_to
           AND ir.range_to > p_from
    ) THEN
        RETURN;
    END IF;
    v_first_block := date_bin(INTERVAL '15 minutes', p_from,
                              TIMESTAMPTZ '2000-01-01 00:00:00+00');
    v_blocks := ceil(EXTRACT(EPOCH FROM p_to - v_first_block) / 900)::INT;
    SELECT count(*)::INT,
           sum(b.wh * b.overlap_s / 900),
           sum(CASE WHEN b.overlap_s < 900
                    THEN b.wh * LEAST(b.overlap_s, 900 - b.overlap_s) / 900
                    ELSE 0 END),
           max(CASE WHEN b.overlap_s < 900
                    THEN LEAST(b.overlap_s, 900 - b.overlap_s)
                    ELSE 0 END)
      INTO v_stored, wh, uncertainty_wh, v_cut_s
      FROM (
          SELECT sum(e.sum_val) AS wh,
                 EXTRACT(EPOCH FROM
                     LEAST(p_to, e.bucket + INTERVAL '15 minutes')
                     - GREATEST(p_from, e.bucket))::DOUBLE PRECISION AS overlap_s
            FROM device_em.energy_15min e
           WHERE e.device = p_device
             AND e.channel = p_channel
             AND e.tag = p_tag
             AND e.bucket >= v_first_block
             AND e.bucket < p_to
           GROUP BY e.bucket
      ) b;
    IF v_stored < v_blocks OR v_cut_s > c_max_cut_s THEN
        wh := NULL;
        uncertainty_wh := NULL;
    END IF;
END;
$$;

-- fn_em_span_energy for many spans in one call, in input order.
CREATE OR REPLACE FUNCTION device_em.fn_em_span_energies(
    p_device  INT[],
    p_channel INT[],
    p_tag     VARCHAR(30)[],
    p_from    TIMESTAMP WITH TIME ZONE[],
    p_to      TIMESTAMP WITH TIME ZONE[]
)
RETURNS TABLE (span INT, wh DOUBLE PRECISION, uncertainty_wh DOUBLE PRECISION)
LANGUAGE sql
STABLE
AS $$
    SELECT u.ord::INT, e.wh, e.uncertainty_wh
      FROM unnest(p_device, p_channel, p_tag, p_from, p_to) WITH ORDINALITY
           AS u(device, channel, tag, span_from, span_to, ord)
     CROSS JOIN LATERAL device_em.fn_em_span_energy(
         u.device, u.channel, u.tag, u.span_from, u.span_to) e
     ORDER BY u.ord;
$$;

-- Greedy acceptance in record order: for each record, the minutes already taken by accepted records before it.
CREATE OR REPLACE FUNCTION device_em.fn_em_accepted_before(p_bits INT[], p_candidate BOOLEAN[])
RETURNS INT[]
LANGUAGE plpgsql
IMMUTABLE
PARALLEL SAFE
AS $$
DECLARE
    v_taken  INT := 0;
    v_before INT[] := '{}';
BEGIN
    FOR i IN 1 .. COALESCE(cardinality(p_bits), 0) LOOP
        v_before := v_before || v_taken;
        IF p_candidate[i] AND v_taken & p_bits[i] = 0 THEN
            v_taken := v_taken | p_bits[i];
        END IF;
    END LOOP;
    RETURN v_before;
END;
$$;

CREATE OR REPLACE FUNCTION device_em.fn_rollup_due_batch(p_limit INT DEFAULT 500)
RETURNS TABLE (
    completed         INT,
    blocked           INT,
    completed_em_sync INT,
    completed_live    INT
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_bucket    TIMESTAMPTZ;
    v_ids       BIGINT[];
BEGIN
    LOCK TABLE ONLY device_em.stats IN ROW EXCLUSIVE MODE;
    SELECT d.bucket INTO v_bucket FROM device_em.rollup_dirty d
     WHERE d.blocked_at IS NULL AND d.ready_at <= now()
     ORDER BY d.ready_at, d.id
       FOR UPDATE SKIP LOCKED LIMIT 1;
    IF NOT FOUND THEN RETURN QUERY SELECT 0, 0, 0, 0; RETURN; END IF;
    SELECT array_agg(c.id ORDER BY c.id)
      INTO v_ids
      FROM (
          SELECT d.id FROM device_em.rollup_dirty d
           WHERE d.bucket = v_bucket AND d.blocked_at IS NULL
             AND d.ready_at <= now()
           ORDER BY d.id
             FOR UPDATE SKIP LOCKED LIMIT GREATEST(1, p_limit)
      ) c;
    RETURN QUERY SELECT * FROM device_em.fn_project_rollup_keys(v_ids);
END;
$$;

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

-- Closes blocks of channels no write closed: every block that ended more than the grace ago, partial when minutes are missing.
-- One call builds at most p_limit channels times p_max_buckets blocks, oldest cursor first; time with no raw is passed in one step.
-- channels: cursors moved, so the caller runs again at once while it is above zero.
CREATE OR REPLACE FUNCTION device_em.fn_em_close_sweep_v7(
    p_close_grace_ms INT,
    p_limit          INT DEFAULT 500,
    p_max_buckets    INT DEFAULT 4
)
RETURNS TABLE (channels INT, blocks BIGINT)
LANGUAGE plpgsql
AS $$
DECLARE
    v_fold   TIMESTAMPTZ := time_bucket(INTERVAL '15 min', device_em.fn_stats_retention_horizon());
    v_to     TIMESTAMPTZ;
    v_dev    INT[];
    v_ch     INT[];
    v_closed TIMESTAMPTZ[];
    v_hi     TIMESTAMPTZ[];
    v_n      BIGINT;
BEGIN
    IF p_close_grace_ms IS NULL OR p_close_grace_ms < 0 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'EM_ROLLUP_TIMING_INVALID';
    END IF;
    IF p_limit IS NULL OR p_limit < 1 OR p_max_buckets IS NULL OR p_max_buckets < 1 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'EM_ROLLUP_SWEEP_LIMIT_INVALID';
    END IF;
    LOCK TABLE ONLY device_em.stats IN ROW EXCLUSIVE MODE;
    v_to := time_bucket(INTERVAL '15 min', now() - make_interval(secs => p_close_grace_ms / 1000.0));
    -- A channel a writer holds is skipped; that writer closes it.
    -- SKIP LOCKED never waits, so taking rows oldest first cannot wait in a cycle with a writer.
    SELECT array_agg(l.device ORDER BY l.device, l.channel),
           array_agg(l.channel ORDER BY l.device, l.channel),
           array_agg(l.closed ORDER BY l.device, l.channel),
           array_agg(LEAST(v_to, COALESCE(time_bucket(INTERVAL '15 min', n.ts), v_to) + p_max_buckets * INTERVAL '15 min')
                     ORDER BY l.device, l.channel)
      INTO v_dev, v_ch, v_closed, v_hi
      FROM (
          SELECT s.device, s.channel,
                 COALESCE(s.closed_to, time_bucket(INTERVAL '15 min', to_timestamp(s.created)), v_fold) AS closed
            FROM device_em.sync s
           WHERE COALESCE(s.closed_to, time_bucket(INTERVAL '15 min', to_timestamp(s.created)), v_fold) < v_to
           ORDER BY 3
           LIMIT p_limit
             FOR UPDATE OF s SKIP LOCKED
      ) l
      LEFT JOIN LATERAL (
          -- The next raw minute: blocks before it have nothing to build.
          SELECT x.ts
            FROM device_em.stats x
           WHERE x.device = l.device
             AND x.ts >= l.closed
             AND x.ts < v_to
             AND x.channel = l.channel
           ORDER BY x.ts
           LIMIT 1
      ) n ON TRUE;
    IF v_dev IS NULL THEN
        RETURN QUERY SELECT 0, 0::BIGINT;
        RETURN;
    END IF;
    v_n := device_em.fn_em_close_blocks_v7(v_dev, v_ch, v_closed, v_hi, ARRAY[]::tstzmultirange[], v_fold);

    -- Minutes a closed block lacks read missing at once, as the write path opens them; an open range is extended, not split.
    -- Only below the channel's last recorded minute, as the completeness scan: time after it is not missing yet.
    WITH piece AS (
        SELECT c.device, c.channel, lower(p) AS lo, upper(p) AS hi
          FROM unnest(v_dev, v_ch, v_closed, v_hi) AS c(device, channel, closed, hi)
          JOIN device_em.sync s
            ON s.device = c.device
           AND s.channel = c.channel
         CROSS JOIN LATERAL unnest(
                 tstzmultirange(tstzrange(c.closed, GREATEST(c.closed, LEAST(c.hi, upper(s.recorded)))))
                 - s.recorded
                 - COALESCE((
                       SELECT range_agg(tstzrange(g.gap_from, g.gap_to))
                         FROM device_em.em_device_gap g
                        WHERE g.device = c.device AND g.channel = c.channel
                          AND g.gap_to > c.closed AND g.gap_from < c.hi
                   ), '{}'::tstzmultirange)
                 - COALESCE((
                       SELECT range_agg(tstzrange(r.range_from, r.range_to))
                         FROM device_em.em_incomplete_range r
                        WHERE r.device = c.device AND r.channel = c.channel
                          AND r.kind = 'missing_records' AND r.resolved_at IS NULL
                          AND r.range_to > c.closed AND r.range_from < c.hi
                   ), '{}'::tstzmultirange)
             ) AS p
         WHERE c.hi > c.closed
           AND s.created IS NOT NULL
           AND s.recorded IS NOT NULL
           AND NOT isempty(s.recorded)
    ),
    grown AS (
        UPDATE device_em.em_incomplete_range r
           SET range_to = p.hi
          FROM piece p
         WHERE r.device = p.device AND r.channel = p.channel
           AND r.kind = 'missing_records' AND r.tag = 'total_act_energy'
           AND r.resolved_at IS NULL
           AND r.range_to = p.lo
        RETURNING p.device, p.channel, p.lo
    )
    INSERT INTO device_em.em_incomplete_range (device, channel, kind, tag, range_from, range_to)
    SELECT p.device, p.channel, 'missing_records', 'total_act_energy', p.lo, p.hi
      FROM piece p
     WHERE NOT EXISTS (SELECT 1 FROM grown g WHERE g.device = p.device AND g.channel = p.channel AND g.lo = p.lo)
     ORDER BY 1, 2, 5
    ON CONFLICT DO NOTHING;
    RETURN QUERY SELECT cardinality(v_dev), v_n;
END;
$$;

-- Raw is dropped only behind every channel's closed blocks, as it waits for the rollup queue.
CREATE OR REPLACE FUNCTION device_em.fn_drop_stats_once(p_retention INTERVAL)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
AS $$
DECLARE
    v_oldest_dirty TIMESTAMPTZ;
    v_oldest_open TIMESTAMPTZ;
    v_horizon TIMESTAMPTZ;
    v_ranges JSONB;
    v_dropped TEXT;
    v_range JSONB;
BEGIN
    -- Parent writes and projection reads take ROW EXCLUSIVE before touching queue keys.
    LOCK TABLE ONLY device_em.stats IN SHARE ROW EXCLUSIVE MODE;
    PERFORM device_em.fn_abandon_held_rollups(NULL);
    SELECT min(bucket) INTO v_oldest_dirty
    FROM device_em.rollup_dirty WHERE abandoned_at IS NULL;
    -- A v7 write gives every channel with raw a cursor; a row with neither cursor nor watermark has no raw to keep.
    SELECT min(COALESCE(closed_to, time_bucket(INTERVAL '15 min', to_timestamp(created))))
      INTO v_oldest_open
      FROM device_em.sync
     WHERE closed_to IS NOT NULL OR created IS NOT NULL;
    v_horizon := now() - p_retention;
    IF v_oldest_dirty IS NOT NULL THEN
        v_horizon := LEAST(v_horizon, v_oldest_dirty);
    END IF;
    IF v_oldest_open IS NOT NULL THEN
        v_horizon := LEAST(v_horizon, v_oldest_open);
    END IF;

    SELECT jsonb_object_agg(
        format('%I.%I', chunk_schema, chunk_name),
        jsonb_build_array(range_start, range_end)
    ) INTO v_ranges
    FROM timescaledb_information.chunks
    WHERE hypertable_schema = 'device_em' AND hypertable_name = 'stats'
      AND range_end <= v_horizon;

    FOR v_dropped IN
        SELECT drop_chunks('device_em.stats', older_than => v_horizon)::text
    LOOP
        v_range := v_ranges -> v_dropped;
        IF v_range IS NULL THEN
            RAISE EXCEPTION USING ERRCODE = 'XX000', MESSAGE = 'STATS_EXPIRY_RANGE_MISSING';
        END IF;
        INSERT INTO device_em.stats_expiry (range_start, range_end)
        VALUES ((v_range->>0)::timestamptz, (v_range->>1)::timestamptz);
    END LOOP;
    RETURN v_horizon;
END;
$$;

-- One call stores the records, moves coverage, and builds every block its watermark closed; old records still merge under the mask.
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
    newper AS (
        SELECT DISTINCT ON (d.device, d.channel) d.device, d.channel::INT AS channel, d.ts, d.period
          FROM settled d
         WHERE d.action = 'raw' AND d.tag = 'total_act_energy'
         ORDER BY d.device, d.channel, d.ts DESC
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
               bool_or(f.action NOT IN ('raw', 'dup', 'copy', 'conflict')) AS held
          FROM settled f
         GROUP BY f.device, f.channel, f.ts, f.span
    ),
    added AS (
        SELECT r.device, r.channel,
               range_agg(r.span) FILTER (WHERE r.kept) AS span,
               range_agg(r.span) FILTER (WHERE r.kept AND r.written) AS written,
               range_agg(r.span) FILTER (WHERE NOT r.kept AND r.held) AS held
          FROM recs r
         GROUP BY 1, 2
    ),
    cov AS (
        SELECT c.device, c.channel, c.created,
               c.recorded + COALESCE(a.span, '{}'::tstzmultirange) AS recorded,
               COALESCE(a.held, '{}'::tstzmultirange) AS held,
               COALESCE(a.written, '{}'::tstzmultirange) AS written,
               COALESCE(a.held, '{}'::tstzmultirange) AS touched
          FROM chan c
          LEFT JOIN added a
            ON a.device = c.device
           AND a.channel = c.channel
    ),
    mark AS MATERIALIZED (
        SELECT v.device, v.channel, v.created AS old_created, v.recorded, v.written, v.touched,
               CASE WHEN v.created IS NULL THEN NULL
                    ELSE GREATEST(v.created, COALESCE((
                        SELECT floor(EXTRACT(EPOCH FROM upper(p)))::BIGINT
                          FROM unnest(v.recorded + v.held
                                   + device_em.fn_em_held_spans(v.device, v.channel, to_timestamp(v.created))
                                   + COALESCE((
                                   SELECT range_agg(tstzrange(g.gap_from, g.gap_to))
                                     FROM device_em.em_device_gap g
                                    WHERE g.device = v.device
                                      AND g.channel = v.channel
                                      AND g.gap_to > to_timestamp(v.created)
                               ), '{}'::tstzmultirange)) AS p
                         WHERE p @> to_timestamp(v.created)
                   ), v.created))
               END AS created
          FROM cov v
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
               period = CASE WHEN np.ts >= COALESCE(s.period_at, '-infinity') THEN np.period ELSE s.period END,
               period_at = CASE WHEN np.ts >= COALESCE(s.period_at, '-infinity') THEN np.ts ELSE s.period_at END
          FROM mark m
          LEFT JOIN newper np
            ON np.device = m.device
           AND np.channel = m.channel
         WHERE s.device = m.device
           AND s.channel = m.channel
           AND (s.recorded IS DISTINCT FROM m.recorded
                OR s.created IS DISTINCT FROM m.created
                OR np.ts >= COALESCE(s.period_at, '-infinity'))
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
    blockinfo AS MATERIALIZED (
        -- Each stored block once, by its unique key: whether the rollup still computes it, else its stored row.
        SELECT k.key_id, k.old, COALESCE(q.queued, FALSE) AS queued,
               e.bucket IS NOT NULL AS has_row, e.source_kind, e.minute_mask, e.minute_vals, e.sample_count
          FROM (SELECT DISTINCT ON (b.key_id) b.key_id, b.bucket, b.device, b.tag, b.domain, b.phase, b.channel, b.old
                  FROM batch b
                 ORDER BY b.key_id) k
          LEFT JOIN LATERAL (
              SELECT TRUE AS queued
                FROM device_em.rollup_dirty r
               WHERE k.old
                 AND r.bucket = k.bucket AND r.device = k.device AND r.tag = k.tag AND r.domain = k.domain
                 AND r.phase IS NOT DISTINCT FROM k.phase
                 AND r.channel IS NOT DISTINCT FROM k.channel
                 AND r.blocked_at IS NULL
                 AND r.abandoned_at IS NULL
               LIMIT 1
          ) q ON TRUE
          LEFT JOIN LATERAL (
              SELECT e.bucket, e.source_kind, e.minute_mask, e.minute_vals, e.sample_count
                FROM device_em.energy_15min e
               WHERE k.old AND q.queued IS NULL
                 AND e.bucket = k.bucket AND e.device = k.device AND e.tag = k.tag AND e.domain = k.domain
                 AND e.phase IS NOT DISTINCT FROM k.phase
                 AND e.channel IS NOT DISTINCT FROM k.channel
               LIMIT 1
          ) e ON TRUE
    ),
    blockarr AS MATERIALIZED (
        -- The same by key id, as arrays; a row reads its block by position.
        SELECT array_agg(bi.queued ORDER BY bi.key_id) AS queued,
               array_agg(bi.has_row ORDER BY bi.key_id) AS has_row,
               array_agg(bi.source_kind ORDER BY bi.key_id) AS source_kind,
               array_agg(bi.minute_mask ORDER BY bi.key_id) AS minute_mask,
               array_agg(bi.sample_count ORDER BY bi.key_id) AS sample_count,
               array_agg(bi.minute_vals IS NOT NULL ORDER BY bi.key_id) AS has_vals,
               array_agg(COALESCE(bi.minute_vals, array_fill(NULL::REAL, ARRAY[15])) ORDER BY bi.key_id) AS vals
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
               ba.has_row[b.key_id] AND ba.source_kind[b.key_id] IS DISTINCT FROM 'em_sync' AS live,
               CASE WHEN NOT ba.has_row[b.key_id] THEN 0
                    WHEN ba.minute_mask[b.key_id] IS NOT NULL THEN ba.minute_mask[b.key_id]
                    WHEN device_em.fn_em_block_proven(ba.sample_count[b.key_id], c.period) THEN 32767
               END AS stored_mask,
               ba.has_row[b.key_id] AND ba.source_kind[b.key_id] = 'em_sync' AND ba.minute_mask[b.key_id] IS NULL
                   AND NOT device_em.fn_em_block_proven(ba.sample_count[b.key_id], c.period) AS legacy_part,
               ba.has_vals[b.key_id] AS has_vals,
               ba.vals[b.key_id][b.slot] AS slot_val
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
        SELECT w.*,
               COALESCE(bit_or(CASE WHEN w.pre = 'new' THEN w.bits END) OVER (
                   PARTITION BY w.device, w.tag, w.domain, w.phase, w.channel, w.bucket
                   ORDER BY w.ts, w.rn ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS earlier_all,
               bool_or(w.pre = 'new' AND w.period > 60) OVER (
                   PARTITION BY w.device, w.tag, w.domain, w.phase, w.channel, w.bucket) AS multi,
               row_number() OVER (
                   PARTITION BY w.device, w.tag, w.domain, w.phase, w.channel, w.bucket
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
                                      PARTITION BY r.device, r.tag, r.domain, r.phase, r.channel, r.bucket) = 32767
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
    newper AS (
        -- The newest raw energy record of each channel carries its period.
        SELECT DISTINCT ON (d.device, d.channel) d.device, d.channel::INT AS channel, d.ts, d.period
          FROM settled d
         WHERE d.action = 'raw' AND d.tag = 'total_act_energy'
         ORDER BY d.device, d.channel, d.ts DESC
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
        SELECT k.bucket, k.device, k.tag, k.domain, k.phase, k.channel, b.*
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
               bool_or(f.raw_tier) AS raw_tier
          FROM final f
         GROUP BY f.device, f.channel, f.ts, f.span
    ),
    added AS (
        SELECT r.device, r.channel,
               range_agg(r.span) FILTER (WHERE r.kept) AS span,
               range_agg(r.span) FILTER (WHERE r.kept AND r.written) AS written,
               range_agg(r.span) FILTER (WHERE NOT r.kept AND r.held) AS held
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
    mark AS MATERIALIZED (
        SELECT v.device, v.channel, v.created AS old_created, v.recorded, v.written, v.touched,
               CASE WHEN v.created IS NULL THEN NULL
                    ELSE GREATEST(v.created, COALESCE((
                        SELECT floor(EXTRACT(EPOCH FROM upper(p)))::BIGINT
                          FROM unnest(v.recorded + v.held
                                   + device_em.fn_em_held_spans(v.device, v.channel, to_timestamp(v.created))
                                   + COALESCE((
                                   SELECT range_agg(tstzrange(g.gap_from, g.gap_to))
                                     FROM device_em.em_device_gap g
                                    WHERE g.device = v.device
                                      AND g.channel = v.channel
                                      AND g.gap_to > to_timestamp(v.created)
                               ), '{}'::tstzmultirange)) AS p
                         WHERE p @> to_timestamp(v.created)
                   ), v.created))
               END AS created
          FROM cov v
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
               period = CASE WHEN np.ts >= COALESCE(s.period_at, '-infinity') THEN np.period ELSE s.period END,
               period_at = CASE WHEN np.ts >= COALESCE(s.period_at, '-infinity') THEN np.ts ELSE s.period_at END
          FROM mark m
          LEFT JOIN newper np
            ON np.device = m.device
           AND np.channel = m.channel
         WHERE s.device = m.device
           AND s.channel = m.channel
           AND (s.recorded IS DISTINCT FROM m.recorded
                OR s.created IS DISTINCT FROM m.created
                OR np.ts >= COALESCE(s.period_at, '-infinity'))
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
    PERFORM device_em.fn_em_close_blocks_v7(
        v_dev, v_ch,
        ARRAY(SELECT COALESCE(x.closed, time_bucket(INTERVAL '15 min', to_timestamp(x.old_created)))
                FROM unnest(v_closed, v_created) WITH ORDINALITY AS x(closed, old_created, i) ORDER BY x.i),
        ARRAY(SELECT time_bucket(INTERVAL '15 min', to_timestamp(x.created))
                FROM unnest(v_new_created) WITH ORDINALITY AS x(created, i) ORDER BY x.i),
        v_rawb, v_fold_before);
    RETURN v_count;
END;
$$;

-- Where each EM channel's blocks are still open: from its close cursor (else its watermark block), never below the fold edge.
CREATE OR REPLACE FUNCTION device_em.fn_em_open_from(p_devices INT[])
RETURNS TABLE (device INT, channel SMALLINT, open_from TIMESTAMPTZ)
LANGUAGE sql
STABLE
AS $$
    SELECT s.device, s.channel::SMALLINT,
           GREATEST(COALESCE(s.closed_to, time_bucket(INTERVAL '15 min', to_timestamp(s.created))),
                    time_bucket(INTERVAL '15 min', device_em.fn_stats_retention_horizon()))
      FROM device_em.sync s
     WHERE s.device = ANY(p_devices)
       AND (s.closed_to IS NOT NULL OR s.created IS NOT NULL);
$$;

-- Keys the blocks do not hold yet, read from raw instead: open EM blocks, and keys the rollup still has queued.
-- One key once, whichever way it is found.
CREATE OR REPLACE FUNCTION device_em.fn_em_unrolled_keys(
    p_devices INT[],
    p_from    TIMESTAMPTZ,
    p_to      TIMESTAMPTZ,
    p_tags    VARCHAR(30)[]
)
RETURNS TABLE (
    bucket  TIMESTAMPTZ,
    device  INT,
    tag     VARCHAR(30),
    domain  VARCHAR(16),
    phase   VARCHAR(1),
    channel SMALLINT
)
LANGUAGE sql
STABLE
AS $$
    SELECT d.bucket, d.device, d.tag, d.domain, d.phase, d.channel
      FROM device_em.rollup_dirty d
     WHERE d.device = ANY(p_devices)
       AND d.tag = ANY(p_tags)
       AND d.bucket >= p_from
       AND d.bucket < p_to
       AND d.blocked_at IS NULL
       AND d.bucket >= COALESCE(device_em.fn_stats_retention_horizon(), '-infinity')
    UNION
    SELECT time_bucket(INTERVAL '15 min', x.ts), x.device, x.tag, x.domain, x.phase, x.channel
      FROM device_em.fn_em_open_from(p_devices) o
     CROSS JOIN LATERAL (
         SELECT st.ts, st.device, st.tag, st.domain, st.phase, st.channel
           FROM device_em.stats st
          WHERE st.device = o.device
            AND st.ts >= GREATEST(o.open_from, p_from)
            AND st.ts < p_to
            AND st.channel = o.channel
            AND st.tag = ANY(p_tags)
            AND st.source = 'em_sync'
         OFFSET 0
     ) x
     WHERE time_bucket(INTERVAL '15 min', x.ts) >= p_from;
$$;

-- Channels whose close cursor lags behind the close grace, and the age of the oldest cursor.
CREATE OR REPLACE FUNCTION device_em.fn_em_close_lag_stats(p_close_grace_ms INT)
RETURNS TABLE (channels_behind BIGINT, oldest_age_seconds DOUBLE PRECISION)
LANGUAGE sql
STABLE
AS $$
    SELECT count(*) FILTER (
               WHERE c.cursor < time_bucket(INTERVAL '15 min', now() - make_interval(secs => p_close_grace_ms / 1000.0))),
           COALESCE(EXTRACT(EPOCH FROM now() - min(c.cursor))::DOUBLE PRECISION, 0)
      FROM (
          SELECT COALESCE(s.closed_to, time_bucket(INTERVAL '15 min', to_timestamp(s.created))) AS cursor
            FROM device_em.sync s
           WHERE s.closed_to IS NOT NULL OR s.created IS NOT NULL
      ) c;
$$;

-- Open EM blocks and queued keys come from raw, by one rule (fn_em_unrolled_keys).
CREATE OR REPLACE FUNCTION device_em.fn_energy_15min_rows(
    p_devices INT[],
    p_from    TIMESTAMPTZ,
    p_to      TIMESTAMPTZ,
    p_tags    VARCHAR(30)[]
)
RETURNS TABLE (
    bucket            TIMESTAMPTZ,
    device            INT,
    tag               VARCHAR(30),
    domain            VARCHAR(16),
    phase             VARCHAR(1),
    channel           SMALLINT,
    sum_val           DOUBLE PRECISION,
    sample_count      BIGINT,
    min_val           DOUBLE PRECISION,
    max_val           DOUBLE PRECISION,
    commodity         VARCHAR(12),
    electrical_source VARCHAR(16)
)
LANGUAGE sql
STABLE
AS $$
    WITH unrolled AS MATERIALIZED (
        SELECT * FROM device_em.fn_em_unrolled_keys(p_devices, p_from, p_to, p_tags)
    ),
    records AS MATERIALIZED (
        SELECT time_bucket(INTERVAL '15 min', r.ts) AS bucket,
               r.device, r.tag, r.domain, r.phase, r.channel,
               sum(r.val) AS sum_val, count(*)::BIGINT AS sample_count,
               min(r.val) AS min_val, max(r.val) AS max_val,
               r.commodity, r.electrical_source
          FROM (SELECT DISTINCT u.bucket FROM unrolled u) b
          CROSS JOIN LATERAL device_em.fn_stats_readings(
              p_devices, b.bucket, b.bucket + INTERVAL '15 min', p_tags, FALSE) r
         WHERE r.source = 'em_sync'
           AND EXISTS (
               SELECT 1 FROM unrolled u
                WHERE u.bucket = b.bucket AND u.device = r.device AND u.tag = r.tag
                  AND u.domain = r.domain AND u.phase IS NOT DISTINCT FROM r.phase
                  AND u.channel IS NOT DISTINCT FROM r.channel
           )
         GROUP BY 1, r.device, r.tag, r.domain, r.phase, r.channel,
                  r.commodity, r.electrical_source
    )
    SELECT e.bucket, e.device, e.tag, e.domain, e.phase, e.channel,
           e.sum_val, e.sample_count, e.min_val, e.max_val,
           e.commodity, e.electrical_source
      FROM device_em.energy_15min e
     WHERE e.device = ANY(p_devices) AND e.bucket >= p_from AND e.bucket < p_to
       AND e.tag = ANY(p_tags)
       AND NOT EXISTS (
           SELECT 1 FROM device_em.fn_represented_energy_sources(p_devices, p_devices) r
            WHERE r.source_device = e.device AND r.source_channel = COALESCE(e.channel, 0)
              AND e.bucket >= r.effective_from AND e.bucket < r.effective_until
              AND device_em.fn_projection_field_covers(r.projection_field, e.tag))
       AND NOT EXISTS (
           SELECT 1 FROM records x
            WHERE x.bucket = e.bucket AND x.device = e.device AND x.tag = e.tag
              AND x.domain = e.domain AND x.phase IS NOT DISTINCT FROM e.phase
              AND x.channel IS NOT DISTINCT FROM e.channel)
    UNION ALL
    SELECT x.bucket, x.device, x.tag, x.domain, x.phase, x.channel,
           x.sum_val, x.sample_count, x.min_val, x.max_val,
           x.commodity, x.electrical_source
      FROM records x;
$$;

-- The logical rows by the same rule, for the meters and the sources of linked custom devices.
CREATE OR REPLACE FUNCTION device_em.fn_logical_energy_15min_rows(
    p_devices INT[],
    p_from    TIMESTAMPTZ,
    p_to      TIMESTAMPTZ,
    p_tags    VARCHAR(30)[]
)
RETURNS TABLE (
    bucket            TIMESTAMPTZ,
    device            INT,
    tag               VARCHAR(30),
    domain            VARCHAR(16),
    phase             VARCHAR(1),
    channel           SMALLINT,
    sum_val           DOUBLE PRECISION,
    sample_count      BIGINT,
    min_val           DOUBLE PRECISION,
    max_val           DOUBLE PRECISION,
    commodity         VARCHAR(12),
    electrical_source VARCHAR(16)
)
LANGUAGE sql
STABLE
AS $$
    WITH linked AS MATERIALIZED (
        SELECT b.virtual_device_list_id AS device,
               b.source_device_list_id AS source_device,
               b.source_channel,
               b.effective_from,
               COALESCE(b.effective_to, 'infinity'::timestamptz) AS effective_until
          FROM device.virtual_energy_binding_projection b
         WHERE b.mode = 'linked'
           AND b.virtual_device_list_id = ANY(p_devices)
    ),
    unrolled AS MATERIALIZED (
        SELECT * FROM device_em.fn_em_unrolled_keys(
            ARRAY(SELECT unnest(p_devices) UNION SELECT l.source_device FROM linked l), p_from, p_to, p_tags)
    ),
    records AS MATERIALIZED (
        SELECT time_bucket(INTERVAL '15 min', r.ts) AS bucket,
               r.device, r.tag, r.domain, r.phase, r.channel,
               sum(r.val) AS sum_val, count(*)::BIGINT AS sample_count,
               min(r.val) AS min_val, max(r.val) AS max_val,
               r.commodity, r.electrical_source
          FROM (SELECT DISTINCT u.bucket FROM unrolled u) b
          CROSS JOIN LATERAL device_em.fn_stats_readings(
              p_devices, b.bucket, b.bucket + INTERVAL '15 min', p_tags, TRUE) r
         WHERE r.source = 'em_sync'
           AND EXISTS (
               SELECT 1 FROM unrolled u
                WHERE u.bucket = b.bucket AND u.tag = r.tag
                  AND u.domain = r.domain AND u.phase IS NOT DISTINCT FROM r.phase
                  AND u.channel IS NOT DISTINCT FROM r.channel
                  AND (u.device = r.device
                       OR EXISTS (
                           SELECT 1 FROM linked l
                            WHERE l.device = r.device
                              AND l.source_device = u.device
                              AND l.source_channel = COALESCE(u.channel, 0)
                              AND u.bucket >= l.effective_from
                              AND u.bucket < l.effective_until))
           )
         GROUP BY 1, r.device, r.tag, r.domain, r.phase, r.channel,
                  r.commodity, r.electrical_source
    )
    SELECT e.bucket, e.device, e.tag, e.domain, e.phase, e.channel,
           e.sum_val, e.sample_count, e.min_val, e.max_val,
           e.commodity, e.electrical_source
      FROM device_em.fn_logical_energy_15min_in_scope(p_devices) e
     WHERE e.bucket >= p_from AND e.bucket < p_to
       AND e.tag = ANY(p_tags)
       AND NOT EXISTS (
           SELECT 1 FROM records x
            WHERE x.bucket = e.bucket AND x.device = e.device AND x.tag = e.tag
              AND x.domain = e.domain AND x.phase IS NOT DISTINCT FROM e.phase
              AND x.channel IS NOT DISTINCT FROM e.channel)
    UNION ALL
    SELECT x.bucket, x.device, x.tag, x.domain, x.phase, x.channel,
           x.sum_val, x.sample_count, x.min_val, x.max_val,
           x.commodity, x.electrical_source
      FROM records x;
$$;

-- An open EM block counts as scheduled: the report reads it from raw and marks it provisional.
CREATE OR REPLACE FUNCTION device_em.fn_rollup_backlog_in_scope(
    p_devices INT[],
    p_from TIMESTAMPTZ,
    p_to TIMESTAMPTZ
)
RETURNS TABLE (state TEXT, reason TEXT, buckets BIGINT)
LANGUAGE sql
STABLE
AS $$
    SELECT q.state, q.reason, sum(q.buckets)::BIGINT
      FROM (
          SELECT CASE
                     WHEN d.blocked_at IS NULL AND d.ready_at > now() THEN 'scheduled'
                     WHEN d.blocked_at IS NULL THEN 'ready'
                     WHEN d.abandoned_at IS NULL THEN 'held'
                     ELSE 'abandoned'
                 END AS state,
                 d.blocked_reason AS reason,
                 count(*)::BIGINT AS buckets
            FROM device_em.rollup_dirty d
           WHERE d.device = ANY(p_devices)
             AND d.bucket >= time_bucket(INTERVAL '15 min', p_from)
             AND d.bucket < p_to
           GROUP BY 1, 2
          UNION ALL
          SELECT 'scheduled', NULL,
                 ceil(EXTRACT(EPOCH FROM LEAST(p_to, now())
                      - GREATEST(o.open_from, time_bucket(INTERVAL '15 min', p_from))) / 900)::BIGINT
            FROM device_em.fn_em_open_from(p_devices) o
           WHERE GREATEST(o.open_from, time_bucket(INTERVAL '15 min', p_from)) < LEAST(p_to, now())
      ) q
     GROUP BY 1, 2;
$$;

CREATE OR REPLACE FUNCTION device_em.fn_sync_status_v2(
    p_devices INT[],
    p_channels INT[]
)
RETURNS TABLE (
    device INT,
    channel INT,
    sync_created BIGINT,
    rollup_pending BIGINT,
    oldest_rollup_dirty TIMESTAMPTZ,
    rollup_scheduled BIGINT
)
LANGUAGE sql
STABLE
AS $$
    WITH requested AS (
        SELECT DISTINCT u.device, u.channel
        FROM unnest(p_devices, p_channels) AS u(device, channel)
    ),
    sync_latest AS (
        SELECT s.device, s.channel, max(s.created) AS sync_created
        FROM device_em.sync s
        WHERE s.device = ANY(p_devices)
        GROUP BY s.device, s.channel
    ),
    dirty AS (
        SELECT d.device, d.channel,
               count(*) FILTER (WHERE NOT (d.blocked_at IS NULL AND d.ready_at > now()))::BIGINT
                   AS rollup_pending,
               min(d.first_dirty) FILTER (WHERE NOT (d.blocked_at IS NULL AND d.ready_at > now()))
                   AS oldest_rollup_dirty,
               count(*) FILTER (WHERE d.blocked_at IS NULL AND d.ready_at > now())::BIGINT
                   AS rollup_scheduled
        FROM device_em.rollup_dirty d
        WHERE d.device = ANY(p_devices)
        GROUP BY d.device, d.channel
    )
    SELECT
        r.device,
        r.channel,
        s.sync_created,
        COALESCE(d.rollup_pending, 0),
        d.oldest_rollup_dirty,
        -- Open EM blocks are not final yet: they count as scheduled.
        COALESCE(d.rollup_scheduled, 0)
            + COALESCE(GREATEST(ceil(EXTRACT(EPOCH FROM now() - o.open_from) / 900), 0)::BIGINT, 0)
    FROM requested r
    LEFT JOIN sync_latest s
      ON s.device = r.device
     AND s.channel = r.channel
    LEFT JOIN dirty d
      ON d.device = r.device
     AND d.channel IS NOT DISTINCT FROM r.channel
    LEFT JOIN device_em.fn_em_open_from(p_devices) o
      ON o.device = r.device
     AND o.channel = r.channel
    ORDER BY r.device, r.channel;
$$;

--------------DOWN
SET search_path TO device_em, public;

-- The tables and columns this file added stay, with their data; only the functions go back.
-- Every raw block v7 has not closed is queued again, so the rollup worker closes it.
INSERT INTO device_em.rollup_dirty (bucket, device, tag, domain, phase, channel, ready_at)
SELECT DISTINCT time_bucket(INTERVAL '15 min', st.ts), st.device, st.tag, st.domain, st.phase, st.channel, now()
  FROM device_em.sync c
  JOIN device_em.stats st
    ON st.device = c.device
   AND st.channel = c.channel
   AND st.ts >= c.closed_to
 WHERE c.closed_to IS NOT NULL
   AND st.source = 'em_sync'
 ORDER BY 1, 2, 3, 4, 5, 6
ON CONFLICT DO NOTHING;

DROP FUNCTION IF EXISTS device_em.fn_append_stats_synced_batch_v7(
    INT[], VARCHAR(30)[], VARCHAR(16)[], VARCHAR(1)[], SMALLINT[], BIGINT[], REAL[], VARCHAR(16),
    INT[], BIGINT[], INT[], INT[], INT[], INT[], BIGINT[], BIGINT[], INT, INT);

DROP FUNCTION IF EXISTS device_em.fn_em_close_sweep_v7(INT, INT, INT);

DROP FUNCTION IF EXISTS device_em.fn_em_close_blocks_v7(INT[], INT[], TIMESTAMPTZ[], TIMESTAMPTZ[], tstzmultirange[], TIMESTAMPTZ);

DROP FUNCTION IF EXISTS device_em.fn_em_accepted_before(INT[], BOOLEAN[]);

DROP FUNCTION IF EXISTS device_em.fn_em_close_lag_stats(INT);

DROP FUNCTION IF EXISTS device_em.fn_em_unrolled_keys(INT[], TIMESTAMPTZ, TIMESTAMPTZ, VARCHAR(30)[]);

DROP FUNCTION IF EXISTS device_em.fn_em_open_from(INT[]);

-- One retention pass under the raw table lock. Callers bound the lock waits.
CREATE OR REPLACE FUNCTION device_em.fn_drop_stats_once(p_retention INTERVAL)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
AS $$
DECLARE
    v_oldest_dirty TIMESTAMPTZ;
    v_horizon TIMESTAMPTZ;
    v_ranges JSONB;
    v_dropped TEXT;
    v_range JSONB;
BEGIN
    -- Parent writes and projection reads take ROW EXCLUSIVE before touching queue keys.
    LOCK TABLE ONLY device_em.stats IN SHARE ROW EXCLUSIVE MODE;
    PERFORM device_em.fn_abandon_held_rollups(NULL);
    SELECT min(bucket) INTO v_oldest_dirty
    FROM device_em.rollup_dirty WHERE abandoned_at IS NULL;
    v_horizon := now() - p_retention;
    IF v_oldest_dirty IS NOT NULL THEN
        v_horizon := LEAST(v_horizon, v_oldest_dirty);
    END IF;

    SELECT jsonb_object_agg(
        format('%I.%I', chunk_schema, chunk_name),
        jsonb_build_array(range_start, range_end)
    ) INTO v_ranges
    FROM timescaledb_information.chunks
    WHERE hypertable_schema = 'device_em' AND hypertable_name = 'stats'
      AND range_end <= v_horizon;

    FOR v_dropped IN
        SELECT drop_chunks('device_em.stats', older_than => v_horizon)::text
    LOOP
        v_range := v_ranges -> v_dropped;
        IF v_range IS NULL THEN
            RAISE EXCEPTION USING ERRCODE = 'XX000', MESSAGE = 'STATS_EXPIRY_RANGE_MISSING';
        END IF;
        INSERT INTO device_em.stats_expiry (range_start, range_end)
        VALUES ((v_range->>0)::timestamptz, (v_range->>1)::timestamptz);
    END LOOP;
    RETURN v_horizon;
END;
$$;

DROP FUNCTION IF EXISTS device_em.fn_project_rollup_keys(BIGINT[], BOOLEAN);

-- C1: the earliest due row picks the bucket; up to p_limit due rows of that
-- bucket are projected. Completed keys are counted by the source the
-- projection saved, so recomputes per bucket are visible per source.
CREATE OR REPLACE FUNCTION device_em.fn_rollup_due_batch(p_limit INT DEFAULT 500)
RETURNS TABLE (
    completed         INT,
    blocked           INT,
    completed_em_sync INT,
    completed_live    INT
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_bucket    TIMESTAMPTZ;
    v_ids       BIGINT[];
    v_keys      device_em.rollup_dirty[];
    v_completed INT;
    v_blocked   INT;
BEGIN
    LOCK TABLE ONLY device_em.stats IN ROW EXCLUSIVE MODE;
    SELECT d.bucket INTO v_bucket FROM device_em.rollup_dirty d
     WHERE d.blocked_at IS NULL AND d.ready_at <= now()
     ORDER BY d.ready_at, d.id
       FOR UPDATE SKIP LOCKED LIMIT 1;
    IF NOT FOUND THEN RETURN QUERY SELECT 0, 0, 0, 0; RETURN; END IF;
    SELECT array_agg(c.id ORDER BY c.id), array_agg(c.d ORDER BY c.id)
      INTO v_ids, v_keys
      FROM (
          SELECT d.id, d FROM device_em.rollup_dirty d
           WHERE d.bucket = v_bucket AND d.blocked_at IS NULL
             AND d.ready_at <= now()
           ORDER BY d.id
             FOR UPDATE SKIP LOCKED LIMIT GREATEST(1, p_limit)
      ) c;
    SELECT p.completed, p.blocked INTO v_completed, v_blocked
      FROM device_em.fn_project_rollup_keys(v_ids) p;
    RETURN QUERY
    SELECT v_completed, v_blocked,
           (count(*) FILTER (WHERE e.source_kind = 'em_sync'))::INT,
           (count(*) FILTER (WHERE e.source_kind = 'live'))::INT
      FROM unnest(v_keys) k
      JOIN device_em.energy_15min e
        ON e.bucket = k.bucket AND e.device = k.device AND e.tag = k.tag
       AND e.domain = k.domain AND e.phase IS NOT DISTINCT FROM k.phase
       AND e.channel IS NOT DISTINCT FROM k.channel
     WHERE NOT EXISTS (
         SELECT 1 FROM device_em.rollup_dirty d WHERE d.id = k.id
     );
END;
$$;

SET search_path TO device_em, public;

DROP FUNCTION IF EXISTS device_em.fn_em_span_energies(
    INT[], INT[], VARCHAR(30)[], TIMESTAMP WITH TIME ZONE[],
    TIMESTAMP WITH TIME ZONE[]);

DROP FUNCTION IF EXISTS device_em.fn_em_span_energy(
    INT, INT, VARCHAR(30), TIMESTAMP WITH TIME ZONE, TIMESTAMP WITH TIME ZONE);

DROP FUNCTION IF EXISTS device_em.fn_em_counter_summary(
    INT[], TIMESTAMP WITH TIME ZONE, TIMESTAMP WITH TIME ZONE);

DROP FUNCTION IF EXISTS device_em.fn_em_counter_reading_push(
    INT[], SMALLINT[], VARCHAR(50)[], DOUBLE PRECISION[], DOUBLE PRECISION[],
    DOUBLE PRECISION[], DOUBLE PRECISION[]);

DROP FUNCTION IF EXISTS device_em.fn_em_meter_holds(INT, INT, BIGINT[], BIGINT[], BOOLEAN);

DROP FUNCTION IF EXISTS device_em.fn_em_meter_check_due(INT[]);

DROP FUNCTION IF EXISTS device_em.fn_em_counter_day_check(INT, INT, DOUBLE PRECISION);

DROP FUNCTION IF EXISTS device_em.fn_em_counter_day_compare(INT, INT, TIMESTAMPTZ, TIMESTAMPTZ, DOUBLE PRECISION);

DROP FUNCTION IF EXISTS device_em.fn_em_counter_day_reason(VARCHAR(32));

DROP FUNCTION IF EXISTS device_em.fn_em_incomplete_ranges_v2(INT[], TIMESTAMPTZ, TIMESTAMPTZ, INT);

-- Roll the code back first: energyRollup.ts calls v6 and the pull pause passes p_limit; merged blocks, held records, sealed coverage and legacy_partial ranges stay.
DROP FUNCTION IF EXISTS device_em.fn_rollup_pull_pause_stats(BIGINT);

DROP FUNCTION IF EXISTS device_em.fn_append_stats_synced_batch_v6(
    INT[], VARCHAR(30)[], VARCHAR(16)[], VARCHAR(1)[], SMALLINT[], BIGINT[],
    REAL[], VARCHAR(16), INT[], BIGINT[], INT[], INT[], INT[], INT[],
    BIGINT[], BIGINT[], INT, INT);

CREATE OR REPLACE FUNCTION device_em.fn_project_rollup_keys(p_ids BIGINT[], p_missing_only BOOLEAN DEFAULT FALSE)
RETURNS TABLE(completed INT, blocked INT)
LANGUAGE plpgsql
SET timescaledb.max_tuples_decompressed_per_dml_transaction TO '0'
AS $$
DECLARE
    v_from TIMESTAMPTZ;
    v_to TIMESTAMPTZ;
    v_expiry BIGINT;
    v_source_available_from TIMESTAMPTZ;
    v_ids BIGINT[];
BEGIN
    LOCK TABLE ONLY device_em.stats IN ROW EXCLUSIVE MODE;
    -- A queue claim skips what another writer holds instead of waiting for it.
    -- fn_append_energy_15min takes these same rows in natural-key order through
    -- ON CONFLICT while this claim takes them by id, so a blocking claim closed
    -- a deadlock cycle. A skipped row stays dirty and is claimed on a later pass.
    SELECT array_agg(locked.id ORDER BY locked.id) INTO v_ids FROM (
        SELECT d.id FROM device_em.rollup_dirty d
        WHERE d.id = ANY(p_ids) ORDER BY d.id FOR UPDATE SKIP LOCKED
    ) locked;
    IF v_ids IS NULL THEN RETURN QUERY SELECT 0, 0; RETURN; END IF;
    SELECT min(bucket), max(bucket) INTO v_from, v_to
    FROM device_em.rollup_dirty WHERE id = ANY(v_ids);
    IF v_from IS NULL THEN RETURN QUERY SELECT 0, 0; RETURN; END IF;
    IF v_from <> v_to THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'EM_ROLLUP_MULTIPLE_PERIODS';
    END IF;
    v_to := v_from + INTERVAL '15 min';
    SELECT COALESCE(max(id), 0) INTO v_expiry FROM device_em.stats_expiry
    WHERE range_start < v_to AND range_end > v_from;

    SELECT source_available_from INTO v_source_available_from
    FROM device_em.stats_retention WHERE singleton;

    RETURN QUERY EXECUTE $project$
    WITH claimed AS MATERIALIZED (
        SELECT * FROM device_em.rollup_dirty WHERE id = ANY($1)
    ), facts AS MATERIALIZED (
        SELECT c.*, r.*, e.source_kind AS saved_source, e.source_expiry_id AS saved_expiry,
               e.bucket IS NOT NULL AS saved_exists
        FROM claimed c
        CROSS JOIN LATERAL (
            WITH raw AS MATERIALIZED (
                SELECT s.ts, s.val, s.source, s.sample_period
                FROM device_em.stats s
                WHERE s.ts >= $2 AND s.ts < $3
                  AND s.device=c.device AND s.tag=c.tag AND s.domain=c.domain
                  AND s.phase IS NOT DISTINCT FROM c.phase
                  AND s.channel IS NOT DISTINCT FROM c.channel
            ), chosen AS (
                SELECT * FROM raw
                WHERE source='em_sync' OR NOT EXISTS (SELECT 1 FROM raw WHERE source='em_sync')
            ), readings AS (
                SELECT ts, min(val::double precision) AS val, max(sample_period) AS period,
                       bool_or(source='em_sync') AS synced,
                       count(DISTINCT val) > 1 OR count(DISTINCT sample_period) > 1
                         OR bool_or(val IS NULL OR val IN ('NaN'::real, 'Infinity'::real, '-Infinity'::real)) AS conflict
                FROM chosen GROUP BY ts
            )
            SELECT sum(val) AS sum_val, count(*) AS sample_count, min(val) AS min_val, max(val) AS max_val,
                   CASE WHEN bool_or(synced) THEN 'em_sync' ELSE 'live' END AS input_source,
                   COALESCE(bool_or(conflict), false) AS conflict,
                   (SELECT bool_and(source='em_sync' AND source IS NOT NULL)
                        OR bool_and(source='live' AND source IS NOT NULL) FROM raw) AS single_source,
                   COALESCE(
                       bool_and(synced AND period IS NOT NULL)
                       AND sum(period::bigint)=EXTRACT(EPOCH FROM $3::timestamptz-$2::timestamptz)
                       AND range_agg(tstzrange(ts, ts + period * INTERVAL '1 second', '[)'))
                           = tstzmultirange(tstzrange($2, $3, '[)')),
                       false
                   ) AS full_sync
            FROM readings
        ) r
        LEFT JOIN device_em.energy_15min e
          ON e.bucket=$2 AND e.device=c.device AND e.tag=c.tag AND e.domain=c.domain
         AND e.phase IS NOT DISTINCT FROM c.phase AND e.channel IS NOT DISTINCT FROM c.channel
    ), decisions AS MATERIALIZED (
        SELECT f.*, CASE
            WHEN sample_count=0 THEN 'missing_input'
            WHEN conflict THEN 'conflicting_input'
            WHEN full_sync THEN NULL
            WHEN NOT saved_exists AND $4=0 THEN NULL
            WHEN saved_source IS NULL AND saved_expiry IS NULL AND $4=0
                 AND bucket >= $6 AND single_source THEN NULL
            WHEN saved_expiry=$4 AND saved_source=input_source THEN NULL
            ELSE 'incomplete_history'
        END AS reason
        FROM facts f WHERE NOT $5 OR NOT f.saved_exists
    ), saved AS (
        INSERT INTO device_em.energy_15min
            (bucket, device, tag, domain, phase, channel,
             sum_val, sample_count, min_val, max_val, source_kind, source_expiry_id)
        SELECT bucket, device, tag, domain, phase, channel,
               sum_val, sample_count, min_val, max_val, input_source, $4
        FROM decisions WHERE reason IS NULL
        ORDER BY bucket, device, tag, domain, phase, channel
        ON CONFLICT (bucket, device, tag, domain, phase, channel) DO UPDATE
        SET sum_val=EXCLUDED.sum_val, sample_count=EXCLUDED.sample_count,
            min_val=EXCLUDED.min_val, max_val=EXCLUDED.max_val,
            source_kind=EXCLUDED.source_kind, source_expiry_id=EXCLUDED.source_expiry_id
        RETURNING 1
    ), held AS (
        UPDATE device_em.rollup_dirty d
        SET blocked_at=clock_timestamp(), blocked_reason=c.reason
        FROM decisions c WHERE d.id=c.id AND c.reason IS NOT NULL
        RETURNING 1
    ), done AS (
        DELETE FROM device_em.rollup_dirty d USING decisions c
        WHERE d.id=c.id AND c.reason IS NULL RETURNING 1
    )
    SELECT (SELECT count(*)::int FROM done), (SELECT count(*)::int FROM held)
    FROM (SELECT count(*) FROM saved) ensure_saved
    $project$ USING v_ids, v_from, v_to, v_expiry, p_missing_only, v_source_available_from;
END;
$$;

-- Coverage rebuilt from stored energy records; the one-time bootstrap source.
CREATE OR REPLACE FUNCTION device_em.fn_em_stats_coverage(
    p_device  INT,
    p_channel INT,
    p_from    TIMESTAMPTZ
)
RETURNS tstzmultirange
LANGUAGE sql
STABLE
AS $$
    SELECT COALESCE(
               range_agg(tstzrange(st.ts, st.ts + make_interval(secs => st.sample_period))),
               '{}'::tstzmultirange)
      FROM device_em.stats st
     WHERE st.device = p_device
       AND st.channel = p_channel
       AND st.tag = 'total_act_energy'
       AND st.source = 'em_sync'
       AND st.sample_period IS NOT NULL
       -- A record starting up to an hour earlier can still cover p_from.
       AND st.ts >= p_from - INTERVAL '1 hour';
$$;

-- Time one channel is accounted for in [p_from, p_to): stored records plus
-- device gaps. Reads the channel's coverage; reads stats only where coverage
-- is not built or not exact.
CREATE OR REPLACE FUNCTION device_em.fn_em_channel_coverage(
    p_device  INT,
    p_channel INT,
    p_from    TIMESTAMPTZ,
    p_to      TIMESTAMPTZ
)
RETURNS tstzmultirange
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_window   tstzmultirange := tstzmultirange(tstzrange(p_from, p_to));
    v_recorded tstzmultirange;
    v_created  BIGINT;
BEGIN
    SELECT s.recorded, s.created INTO v_recorded, v_created
      FROM device_em.sync s
     WHERE s.device = p_device
       AND s.channel = p_channel;
    IF v_recorded IS NULL
       OR p_from < device_em.fn_em_coverage_floor(
              v_created, device_em.fn_stats_retention_horizon()) THEN
        RETURN device_em.fn_em_record_coverage(p_device, p_channel, p_from, p_to)
               * v_window;
    END IF;
    RETURN (v_recorded + COALESCE((
               SELECT range_agg(tstzrange(g.gap_from, g.gap_to))
                 FROM device_em.em_device_gap g
                WHERE g.device = p_device
                  AND g.channel = p_channel
                  AND g.gap_to > p_from
                  AND g.gap_from < p_to
           ), '{}'::tstzmultirange)) * v_window;
END;
$$;

-- 20175 on coverage: scans [scanned_to, horizon) for ranges with neither a
-- record nor a device gap; the horizon is the earlier of p_until and the end
-- of the last stored record.
CREATE OR REPLACE FUNCTION device_em.fn_em_scan_missing(
    p_device   INT,
    p_channel  INT,
    p_until    TIMESTAMP WITH TIME ZONE,
    p_max_span INTERVAL
)
RETURNS VOID
LANGUAGE plpgsql
AS $$
DECLARE
    v_from     TIMESTAMP WITH TIME ZONE;
    v_start    TIMESTAMP WITH TIME ZONE;
    v_last     TIMESTAMP WITH TIME ZONE;
    v_horizon  TIMESTAMP WITH TIME ZONE;
    v_recorded tstzmultirange;
    v_created  BIGINT;
BEGIN
    SELECT s.scanned_to INTO v_from
      FROM device_em.em_completeness_state s
     WHERE s.device = p_device AND s.channel = p_channel
       FOR UPDATE;
    v_start := COALESCE(v_from, p_until - p_max_span);
    SELECT s.recorded, s.created INTO v_recorded, v_created
      FROM device_em.sync s
     WHERE s.device = p_device AND s.channel = p_channel;
    IF v_recorded IS NOT NULL
       AND v_start >= device_em.fn_em_coverage_floor(
               v_created, device_em.fn_stats_retention_horizon()) THEN
        SELECT max(upper(p)) INTO v_last
          FROM unnest(v_recorded) AS p
         WHERE upper(p) > v_start
           AND lower(p) < p_until;
    ELSE
        SELECT max(st.ts + make_interval(secs => st.sample_period)) INTO v_last
          FROM device_em.stats st
         WHERE st.device = p_device
           AND st.channel = p_channel
           AND st.tag = 'total_act_energy'
           AND st.source = 'em_sync'
           AND st.sample_period IS NOT NULL
           AND st.ts >= v_start
           AND st.ts < p_until;
    END IF;
    v_horizon := LEAST(p_until, COALESCE(v_last, p_until));
    IF v_from IS NULL THEN
        INSERT INTO device_em.em_completeness_state (device, channel, scanned_to)
        VALUES (p_device, p_channel, v_horizon);
        RETURN;
    END IF;
    IF v_last IS NULL THEN
        RETURN;
    END IF;
    v_horizon := LEAST(v_horizon, v_from + p_max_span);
    IF v_horizon <= v_from THEN
        RETURN;
    END IF;
    INSERT INTO device_em.em_incomplete_range
        (device, channel, kind, tag, range_from, range_to)
    SELECT p_device, p_channel, 'missing_records', 'total_act_energy',
           lower(piece), upper(piece)
      FROM unnest(
               tstzmultirange(tstzrange(v_from, v_horizon))
               - device_em.fn_em_channel_coverage(
                     p_device, p_channel, v_from, v_horizon)
           ) AS piece
    ON CONFLICT DO NOTHING;
    UPDATE device_em.em_completeness_state
       SET scanned_to = v_horizon
     WHERE device = p_device AND channel = p_channel;
END;
$$;

-- The earliest still-missing part of the stored open ranges below each
-- channel's complete-up-to, cut at the retention horizon. Current coverage
-- and device gaps are subtracted, so a hole filled since the last scan is not
-- pulled again.
CREATE OR REPLACE FUNCTION device_em.fn_em_sync_open_holes(p_devices INT[])
RETURNS TABLE (
    device    INT,
    channel   INT,
    hole_from BIGINT,
    hole_to   BIGINT
)
LANGUAGE sql
STABLE
AS $$
    SELECT s.device, s.channel, h.hole_from, h.hole_to
      FROM device_em.sync s
     CROSS JOIN LATERAL (
         SELECT EXTRACT(EPOCH FROM lower(p))::BIGINT AS hole_from,
                EXTRACT(EPOCH FROM upper(p))::BIGINT AS hole_to
           FROM device_em.em_incomplete_range r
          CROSS JOIN LATERAL (
              SELECT GREATEST(
                         r.range_from,
                         COALESCE(device_em.fn_stats_retention_horizon(), '-infinity')
                     ) AS cut_from
          ) c
          CROSS JOIN LATERAL unnest(
              tstzmultirange(tstzrange(c.cut_from, r.range_to))
              - device_em.fn_em_channel_coverage(
                    r.device, r.channel, c.cut_from, r.range_to)
          ) AS p
          WHERE r.device = s.device
            AND r.channel = s.channel
            AND r.kind = 'missing_records'
            AND r.resolved_at IS NULL
            AND r.range_to <= to_timestamp(s.created)
            AND r.range_to > COALESCE(device_em.fn_stats_retention_horizon(), '-infinity')
          ORDER BY r.range_from, lower(p)
          LIMIT 1
     ) h
     WHERE s.device = ANY(p_devices)
       AND s.channel IS NOT NULL
       AND s.created IS NOT NULL
     ORDER BY s.device, s.channel;
$$;

-- 20175 plus the retention cut after the scan.
CREATE OR REPLACE FUNCTION device_em.fn_em_completeness_check(
    p_device        INT,
    p_channel       INT,
    p_now           TIMESTAMP WITH TIME ZONE,
    p_settle        INTERVAL,
    p_max_span      INTERVAL,
    p_lookback      INTERVAL,
    p_tolerance_pct DOUBLE PRECISION
)
RETURNS TABLE (
    kind        VARCHAR(24),
    tag         VARCHAR(30),
    range_from  TIMESTAMP WITH TIME ZONE,
    range_to    TIMESTAMP WITH TIME ZONE,
    expected_wh DOUBLE PRECISION,
    stored_wh   DOUBLE PRECISION
)
LANGUAGE plpgsql
AS $$
DECLARE
    -- detected_at and resolved_at default to the transaction time.
    v_started TIMESTAMP WITH TIME ZONE := now();
BEGIN
    PERFORM device_em.fn_em_recheck_missing(p_device, p_channel);
    PERFORM device_em.fn_em_scan_missing(
        p_device, p_channel, p_now - p_settle, p_max_span);
    PERFORM device_em.fn_em_mark_beyond_retention(p_device, p_channel);
    PERFORM device_em.fn_em_check_counters(
        p_device, p_channel, p_now - p_settle, p_lookback, p_tolerance_pct);
    RETURN QUERY
    SELECT r.kind, r.tag, r.range_from, r.range_to, r.expected_wh, r.stored_wh
      FROM device_em.em_incomplete_range r
     WHERE r.device = p_device
       AND r.channel = p_channel
       AND r.resolved_at IS NULL
       AND r.detected_at >= v_started
       AND NOT EXISTS (
           -- A still-missing remainder of a range found earlier is not new.
           SELECT 1
             FROM device_em.em_incomplete_range old
            WHERE old.device = r.device
              AND old.channel = r.channel
              AND old.kind = r.kind
              AND old.resolved_at >= v_started
              AND tstzrange(old.range_from, old.range_to)
                  @> tstzrange(r.range_from, r.range_to)
       )
     ORDER BY r.range_from;
END;
$$;

DROP FUNCTION IF EXISTS device_em.fn_em_history_seal(INT, INT);

DROP FUNCTION IF EXISTS device_em.fn_em_block_status(INT, INT, TIMESTAMPTZ, TIMESTAMPTZ);

DROP FUNCTION IF EXISTS device_em.fn_em_sync_open_holes_v2(INT[], INT);

DROP FUNCTION IF EXISTS device_em.fn_em_held_spans(INT, INT, TIMESTAMPTZ);

DROP FUNCTION IF EXISTS device_em.fn_em_coverage_seal(INT, INT, TIMESTAMPTZ);

DROP FUNCTION IF EXISTS device_em.fn_em_cover_bits(tstzmultirange, TIMESTAMPTZ, BOOLEAN);

DROP FUNCTION IF EXISTS device_em.fn_em_block_proven(BIGINT, INT);

DROP FUNCTION IF EXISTS device_em.fn_em_channel_period(INT, INT);

DROP FUNCTION IF EXISTS device_em.fn_rollup_bucket_values(
    TIMESTAMPTZ[], REAL[], VARCHAR(16)[], INT[], TIMESTAMPTZ, TIMESTAMPTZ);

DROP FUNCTION IF EXISTS device_em.fn_em_merge_minute_vals(REAL[], REAL[]);

DROP FUNCTION IF EXISTS device_em.fn_em_keeps_minute_vals(VARCHAR(30));

DROP FUNCTION IF EXISTS device_em.fn_em_minute_bits(TIMESTAMPTZ, INT, TIMESTAMPTZ);

CREATE OR REPLACE FUNCTION device_em.fn_synced(
    p_device INT,
    p_created BIGINT,
    p_channel INT
)
RETURNS TABLE (created BIGINT)
LANGUAGE sql
AS
$$
    INSERT INTO device_em.sync (device, created, channel)
    VALUES (p_device, p_created, p_channel)
    ON CONFLICT (device, channel)
    DO UPDATE SET created = GREATEST(device_em.sync.created, EXCLUDED.created)
    RETURNING device_em.sync.created;
$$;

CREATE OR REPLACE FUNCTION device_em.fn_last_sync(
    p_device INT,
    p_channel INT
)
    RETURNS table (created BIGINT)
AS
$$
    BEGIN
        IF (p_channel = -1) THEN
            RETURN QUERY (
                SELECT * FROM (
                    SELECT MAX(s.created) AS created FROM device_em.sync AS s WHERE s.device = p_device
                ) AS t WHERE t.created IS NOT NULL
            );
        ELSE
            RETURN QUERY (
                SELECT * FROM (
                    SELECT MAX(s.created) AS created FROM device_em.sync AS s WHERE s.device = p_device AND s.channel = p_channel
                ) AS t WHERE t.created IS NOT NULL
            );
        END IF;
    END;
$$
LANGUAGE plpgsql;

-- 20022 without rows that hold coverage but no seeded bookmark yet.
CREATE OR REPLACE FUNCTION device_em.fn_last_sync_batch(
    p_devices INT[]
)
    RETURNS TABLE (device INT, channel INT, created BIGINT)
AS
$$
    SELECT s.device, s.channel, MAX(s.created) AS created
      FROM device_em.sync AS s
     WHERE s.device = ANY(p_devices)
       AND s.created IS NOT NULL
     GROUP BY s.device, s.channel;
$$
LANGUAGE sql STABLE;

-- Per channel: the bookmark and the first stored record after it, so a pull
-- asks only for the hole between them. Read from coverage once it is built.
CREATE OR REPLACE FUNCTION device_em.fn_em_sync_positions(p_devices INT[])
RETURNS TABLE (
    device      INT,
    channel     INT,
    created     BIGINT,
    next_stored BIGINT
)
LANGUAGE sql
STABLE
AS $$
    SELECT s.device, s.channel, s.created,
           CASE WHEN s.recorded IS NOT NULL THEN (
               SELECT EXTRACT(EPOCH FROM min(lower(p)))::BIGINT
                 FROM unnest(s.recorded) AS p
                WHERE lower(p) > to_timestamp(s.created)
                  AND lower(p) < to_timestamp(s.created) + INTERVAL '1 day'
           ) ELSE (
               SELECT EXTRACT(EPOCH FROM min(st.ts))::BIGINT
                 FROM device_em.stats st
                WHERE st.device = s.device
                  AND st.channel = s.channel
                  AND st.tag = 'total_act_energy'
                  AND st.source = 'em_sync'
                  AND st.ts > to_timestamp(s.created)
                  AND st.ts < to_timestamp(s.created) + INTERVAL '1 day'
           ) END
      FROM device_em.sync s
     WHERE s.device = ANY(p_devices)
       AND s.channel IS NOT NULL
       AND s.created IS NOT NULL
     ORDER BY s.device, s.channel;
$$;

-- 15-minute rows for a scope: the rollup, except where a meter's records are
-- not rolled yet (queued and not blocked): there the meter's own minute
-- records under the shared raw rule, never live rows. Only buckets inside raw
-- retention, so a partly expired bucket keeps its saved total. A custom device
-- in the scope owns the source channels it represents (20163).
CREATE OR REPLACE FUNCTION device_em.fn_energy_15min_rows(
    p_devices INT[],
    p_from    TIMESTAMPTZ,
    p_to      TIMESTAMPTZ,
    p_tags    VARCHAR(30)[]
)
RETURNS TABLE (
    bucket            TIMESTAMPTZ,
    device            INT,
    tag               VARCHAR(30),
    domain            VARCHAR(16),
    phase             VARCHAR(1),
    channel           SMALLINT,
    sum_val           DOUBLE PRECISION,
    sample_count      BIGINT,
    min_val           DOUBLE PRECISION,
    max_val           DOUBLE PRECISION,
    commodity         VARCHAR(12),
    electrical_source VARCHAR(16)
)
LANGUAGE sql
STABLE
AS $$
    WITH unrolled AS MATERIALIZED (
        SELECT d.bucket, d.device, d.tag, d.domain, d.phase, d.channel
          FROM device_em.rollup_dirty d
         WHERE d.device = ANY(p_devices)
           AND d.tag = ANY(p_tags)
           AND d.bucket >= p_from
           AND d.bucket < p_to
           AND d.blocked_at IS NULL
           AND d.bucket >= COALESCE(device_em.fn_stats_retention_horizon(), '-infinity')
    ),
    records AS MATERIALIZED (
        SELECT time_bucket(INTERVAL '15 min', r.ts) AS bucket,
               r.device, r.tag, r.domain, r.phase, r.channel,
               sum(r.val) AS sum_val, count(*)::BIGINT AS sample_count,
               min(r.val) AS min_val, max(r.val) AS max_val,
               r.commodity, r.electrical_source
          FROM (SELECT DISTINCT u.bucket FROM unrolled u) b
          CROSS JOIN LATERAL device_em.fn_stats_readings(
              p_devices, b.bucket, b.bucket + INTERVAL '15 min', p_tags, FALSE) r
         WHERE r.source = 'em_sync'
           AND EXISTS (
               SELECT 1 FROM unrolled u
                WHERE u.bucket = b.bucket AND u.device = r.device AND u.tag = r.tag
                  AND u.domain = r.domain AND u.phase IS NOT DISTINCT FROM r.phase
                  AND u.channel IS NOT DISTINCT FROM r.channel
           )
         GROUP BY 1, r.device, r.tag, r.domain, r.phase, r.channel,
                  r.commodity, r.electrical_source
    )
    SELECT e.bucket, e.device, e.tag, e.domain, e.phase, e.channel,
           e.sum_val, e.sample_count, e.min_val, e.max_val,
           e.commodity, e.electrical_source
      FROM device_em.energy_15min e
     WHERE e.device = ANY(p_devices) AND e.bucket >= p_from AND e.bucket < p_to
       AND e.tag = ANY(p_tags)
       AND NOT EXISTS (
           SELECT 1 FROM device_em.fn_represented_energy_sources(p_devices, p_devices) r
            WHERE r.source_device = e.device AND r.source_channel = COALESCE(e.channel, 0)
              AND e.bucket >= r.effective_from AND e.bucket < r.effective_until
              AND device_em.fn_projection_field_covers(r.projection_field, e.tag))
       AND NOT EXISTS (
           SELECT 1 FROM records x
            WHERE x.bucket = e.bucket AND x.device = e.device AND x.tag = e.tag
              AND x.domain = e.domain AND x.phase IS NOT DISTINCT FROM e.phase
              AND x.channel IS NOT DISTINCT FROM e.channel)
    UNION ALL
    SELECT x.bucket, x.device, x.tag, x.domain, x.phase, x.channel,
           x.sum_val, x.sample_count, x.min_val, x.max_val,
           x.commodity, x.electrical_source
      FROM records x;
$$;

-- fn_energy_15min_rows for the logical rows: a key not rolled yet is read from
-- the meter's own minute records, for the meter and for every linked custom
-- device that reads that key. Which tags a custom device reads is decided by
-- the logical views (fn_stats_readings with p_logical); a record row of a
-- custom device is matched to its source key through the linked binding.
CREATE OR REPLACE FUNCTION device_em.fn_logical_energy_15min_rows(
    p_devices INT[],
    p_from    TIMESTAMPTZ,
    p_to      TIMESTAMPTZ,
    p_tags    VARCHAR(30)[]
)
RETURNS TABLE (
    bucket            TIMESTAMPTZ,
    device            INT,
    tag               VARCHAR(30),
    domain            VARCHAR(16),
    phase             VARCHAR(1),
    channel           SMALLINT,
    sum_val           DOUBLE PRECISION,
    sample_count      BIGINT,
    min_val           DOUBLE PRECISION,
    max_val           DOUBLE PRECISION,
    commodity         VARCHAR(12),
    electrical_source VARCHAR(16)
)
LANGUAGE sql
STABLE
AS $$
    WITH linked AS MATERIALIZED (
        SELECT b.virtual_device_list_id AS device,
               b.source_device_list_id AS source_device,
               b.source_channel,
               b.effective_from,
               COALESCE(b.effective_to, 'infinity'::timestamptz) AS effective_until
          FROM device.virtual_energy_binding_projection b
         WHERE b.mode = 'linked'
           AND b.virtual_device_list_id = ANY(p_devices)
    ),
    unrolled AS MATERIALIZED (
        SELECT d.bucket, d.device, d.tag, d.domain, d.phase, d.channel
          FROM device_em.rollup_dirty d
         WHERE d.tag = ANY(p_tags)
           AND d.bucket >= p_from
           AND d.bucket < p_to
           AND d.blocked_at IS NULL
           AND d.bucket >= COALESCE(device_em.fn_stats_retention_horizon(), '-infinity')
           AND (d.device = ANY(p_devices)
                OR d.device IN (SELECT l.source_device FROM linked l))
    ),
    records AS MATERIALIZED (
        SELECT time_bucket(INTERVAL '15 min', r.ts) AS bucket,
               r.device, r.tag, r.domain, r.phase, r.channel,
               sum(r.val) AS sum_val, count(*)::BIGINT AS sample_count,
               min(r.val) AS min_val, max(r.val) AS max_val,
               r.commodity, r.electrical_source
          FROM (SELECT DISTINCT u.bucket FROM unrolled u) b
          CROSS JOIN LATERAL device_em.fn_stats_readings(
              p_devices, b.bucket, b.bucket + INTERVAL '15 min', p_tags, TRUE) r
         WHERE r.source = 'em_sync'
           AND EXISTS (
               SELECT 1 FROM unrolled u
                WHERE u.bucket = b.bucket AND u.tag = r.tag
                  AND u.domain = r.domain AND u.phase IS NOT DISTINCT FROM r.phase
                  AND u.channel IS NOT DISTINCT FROM r.channel
                  AND (u.device = r.device
                       OR EXISTS (
                           SELECT 1 FROM linked l
                            WHERE l.device = r.device
                              AND l.source_device = u.device
                              AND l.source_channel = COALESCE(u.channel, 0)
                              AND u.bucket >= l.effective_from
                              AND u.bucket < l.effective_until))
           )
         GROUP BY 1, r.device, r.tag, r.domain, r.phase, r.channel,
                  r.commodity, r.electrical_source
    )
    SELECT e.bucket, e.device, e.tag, e.domain, e.phase, e.channel,
           e.sum_val, e.sample_count, e.min_val, e.max_val,
           e.commodity, e.electrical_source
      FROM device_em.fn_logical_energy_15min_in_scope(p_devices) e
     WHERE e.bucket >= p_from AND e.bucket < p_to
       AND e.tag = ANY(p_tags)
       AND NOT EXISTS (
           SELECT 1 FROM records x
            WHERE x.bucket = e.bucket AND x.device = e.device AND x.tag = e.tag
              AND x.domain = e.domain AND x.phase IS NOT DISTINCT FROM e.phase
              AND x.channel IS NOT DISTINCT FROM e.channel)
    UNION ALL
    SELECT x.bucket, x.device, x.tag, x.domain, x.phase, x.channel,
           x.sum_val, x.sample_count, x.min_val, x.max_val,
           x.commodity, x.electrical_source
      FROM records x;
$$;

-- Report scope: due work is 'ready'; work waiting for its bucket to close or
-- its debounce is 'scheduled'; blocked work is held or abandoned.
CREATE OR REPLACE FUNCTION device_em.fn_rollup_backlog_in_scope(
    p_devices INT[],
    p_from TIMESTAMPTZ,
    p_to TIMESTAMPTZ
)
RETURNS TABLE (state TEXT, reason TEXT, buckets BIGINT)
LANGUAGE sql
STABLE
AS $$
    SELECT CASE
               WHEN d.blocked_at IS NULL AND d.ready_at > now() THEN 'scheduled'
               WHEN d.blocked_at IS NULL THEN 'ready'
               WHEN d.abandoned_at IS NULL THEN 'held'
               ELSE 'abandoned'
           END,
           d.blocked_reason,
           count(*)::BIGINT
    FROM device_em.rollup_dirty d
    WHERE d.device = ANY(p_devices)
      AND d.bucket >= time_bucket(INTERVAL '15 min', p_from)
      AND d.bucket < p_to
    GROUP BY 1, 2;
$$;

-- Per channel: pending is due and blocked work; scheduled is work waiting for
-- its bucket to close, which no reader needs to wait for.
CREATE OR REPLACE FUNCTION device_em.fn_sync_status_v2(
    p_devices INT[],
    p_channels INT[]
)
RETURNS TABLE (
    device INT,
    channel INT,
    sync_created BIGINT,
    rollup_pending BIGINT,
    oldest_rollup_dirty TIMESTAMPTZ,
    rollup_scheduled BIGINT
)
LANGUAGE sql
STABLE
AS $$
    WITH requested AS (
        SELECT DISTINCT u.device, u.channel
        FROM unnest(p_devices, p_channels) AS u(device, channel)
    ),
    sync_latest AS (
        SELECT s.device, s.channel, max(s.created) AS sync_created
        FROM device_em.sync s
        WHERE s.device = ANY(p_devices)
        GROUP BY s.device, s.channel
    ),
    dirty AS (
        SELECT d.device, d.channel,
               count(*) FILTER (WHERE NOT (d.blocked_at IS NULL AND d.ready_at > now()))::BIGINT
                   AS rollup_pending,
               min(d.first_dirty) FILTER (WHERE NOT (d.blocked_at IS NULL AND d.ready_at > now()))
                   AS oldest_rollup_dirty,
               count(*) FILTER (WHERE d.blocked_at IS NULL AND d.ready_at > now())::BIGINT
                   AS rollup_scheduled
        FROM device_em.rollup_dirty d
        WHERE d.device = ANY(p_devices)
        GROUP BY d.device, d.channel
    )
    SELECT
        r.device,
        r.channel,
        s.sync_created,
        COALESCE(d.rollup_pending, 0),
        d.oldest_rollup_dirty,
        COALESCE(d.rollup_scheduled, 0)
    FROM requested r
    LEFT JOIN sync_latest s
      ON s.device = r.device
     AND s.channel = r.channel
    LEFT JOIN dirty d
      ON d.device = r.device
     AND d.channel IS NOT DISTINCT FROM r.channel
    ORDER BY r.device, r.channel;
$$;
