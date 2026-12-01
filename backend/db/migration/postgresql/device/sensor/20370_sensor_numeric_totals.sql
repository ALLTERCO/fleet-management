--------------UP
-- Stored hourly, daily and monthly sensor rows, kept like the stored energy totals (20281):
-- late writes log their (device, UTC day), a job rebuilds logged days from numeric_15min.
SET search_path TO public;

-- Same columns as numeric_15min; device and kind lead the key because reads filter on both.
CREATE TABLE IF NOT EXISTS device_sensor.numeric_1h (
    bucket       TIMESTAMPTZ      NOT NULL,
    device       INTEGER          NOT NULL,
    source       VARCHAR(12)      NOT NULL,
    kind         VARCHAR(24)      NOT NULL,
    channel      SMALLINT,
    sum_val      DOUBLE PRECISION NOT NULL,
    sample_count BIGINT           NOT NULL,
    min_val      DOUBLE PRECISION,
    max_val      DOUBLE PRECISION
);

SELECT create_hypertable('device_sensor.numeric_1h', 'bucket', chunk_time_interval => INTERVAL '30 days', if_not_exists => TRUE);

CREATE UNIQUE INDEX IF NOT EXISTS device_sensor__numeric_1h_key
    ON device_sensor.numeric_1h (device, kind, bucket, source, channel) NULLS NOT DISTINCT;

ALTER TABLE device_sensor.numeric_1h SET (timescaledb.compress = TRUE, timescaledb.compress_segmentby = 'device, kind', timescaledb.compress_orderby = 'bucket');

SELECT add_compression_policy('device_sensor.numeric_1h', compress_after => INTERVAL '7 days', if_not_exists => TRUE);

-- Plain tables: 24 and about 730 times fewer rows than the hourly one.
CREATE TABLE IF NOT EXISTS device_sensor.numeric_1d (LIKE device_sensor.numeric_1h);
CREATE UNIQUE INDEX IF NOT EXISTS device_sensor__numeric_1d_key
    ON device_sensor.numeric_1d (device, kind, bucket, source, channel) NULLS NOT DISTINCT;

CREATE TABLE IF NOT EXISTS device_sensor.numeric_1mo (LIKE device_sensor.numeric_1h);
CREATE UNIQUE INDEX IF NOT EXISTS device_sensor__numeric_1mo_key
    ON device_sensor.numeric_1mo (device, kind, bucket, source, channel) NULLS NOT DISTINCT;

-- Append only: a rebuild deletes exactly the ids it read, so a row committed later is never lost.
CREATE TABLE IF NOT EXISTS device_sensor.numeric_total_log (
    id     BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    device INTEGER NOT NULL,
    day    DATE    NOT NULL
);
CREATE INDEX IF NOT EXISTS device_sensor__numeric_total_log_device ON device_sensor.numeric_total_log (device, day);

-- threshold: writes to buckets before it are logged. complete_to: every bucket before it is stored or logged.
CREATE TABLE IF NOT EXISTS device_sensor.numeric_total_watermark (
    singleton   BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
    threshold   TIMESTAMPTZ,
    complete_to TIMESTAMPTZ
);
INSERT INTO device_sensor.numeric_total_watermark (singleton) VALUES (TRUE) ON CONFLICT DO NOTHING;

-- Writers hold this lock shared; the job takes it alone to move the threshold, so no write slips between.
CREATE OR REPLACE FUNCTION device_sensor.fn_numeric_total_lock_key()
RETURNS BIGINT
LANGUAGE sql
IMMUTABLE
AS $$
    SELECT hashtext('device_sensor.numeric_total_threshold')::BIGINT;
$$;

-- The writer logs its own late readings below; a delete is rare, so it logs row by row.
-- Under a frozen snapshot the threshold read can be old, so such a writer logs every row.
CREATE OR REPLACE FUNCTION device_sensor.fn_numeric_total_log_deleted()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    PERFORM pg_advisory_xact_lock_shared(device_sensor.fn_numeric_total_lock_key());
    IF OLD.bucket < (SELECT w.threshold FROM device_sensor.numeric_total_watermark w)
       OR current_setting('transaction_isolation') <> 'read committed' THEN
        INSERT INTO device_sensor.numeric_total_log (device, day)
        VALUES (OLD.device, (OLD.bucket AT TIME ZONE 'UTC')::DATE);
    END IF;
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_numeric_total_deleted ON device_sensor.numeric_15min;
CREATE TRIGGER trg_numeric_total_deleted
AFTER DELETE ON device_sensor.numeric_15min
FOR EACH ROW EXECUTE FUNCTION device_sensor.fn_numeric_total_log_deleted();

-- The one writer of numeric_15min. Late readings log their device-days, in the same transaction as the rows.
-- A statement trigger with transition tables did the same at about 10% of the write; this check is one pass over the arrays.
-- shortcut: a new writer of numeric_15min must log late rows the same way, or the stored rows miss them until a rebuild.
CREATE OR REPLACE FUNCTION device_sensor.fn_append_numeric_15min(
    p_device  INT[],
    p_source  VARCHAR(12)[],
    p_kind    VARCHAR(24)[],
    p_channel SMALLINT[],
    p_ts      BIGINT[],
    p_val     REAL[]
)
RETURNS void
LANGUAGE sql
SET timescaledb.max_tuples_decompressed_per_dml_transaction TO '0'
AS
$$
    SELECT pg_advisory_xact_lock_shared(device_sensor.fn_numeric_total_lock_key());
    INSERT INTO device_sensor.numeric_total_log (device, day)
    SELECT DISTINCT u.device, (to_timestamp(u._ts) AT TIME ZONE 'UTC')::DATE
      FROM unnest(p_device, p_ts) AS u(device, _ts)
     CROSS JOIN device_sensor.numeric_total_watermark w
     WHERE time_bucket(INTERVAL '15 min', to_timestamp(u._ts)) < w.threshold
        OR current_setting('transaction_isolation') <> 'read committed';
    INSERT INTO device_sensor.numeric_15min
        (bucket, device, source, kind, channel,
         sum_val, sample_count, min_val, max_val)
    SELECT
        time_bucket(INTERVAL '15 min', to_timestamp(u._ts)),
        u.device, u.source, u.kind, u.channel,
        SUM(u.val::DOUBLE PRECISION),
        COUNT(*),
        MIN(u.val::DOUBLE PRECISION),
        MAX(u.val::DOUBLE PRECISION)
    FROM unnest(p_device, p_source, p_kind, p_channel, p_ts, p_val)
         AS u(device, source, kind, channel, _ts, val)
    GROUP BY 1, u.device, u.source, u.kind, u.channel
    ON CONFLICT (bucket, device, source, kind, channel) DO UPDATE
    SET sum_val      = device_sensor.numeric_15min.sum_val + EXCLUDED.sum_val,
        sample_count = device_sensor.numeric_15min.sample_count + EXCLUDED.sample_count,
        min_val      = LEAST(device_sensor.numeric_15min.min_val, EXCLUDED.min_val),
        max_val      = GREATEST(device_sensor.numeric_15min.max_val, EXCLUDED.max_val);
$$;

-- Waits for writers in flight, then moves the threshold; a writer after it sees the new value and logs.
-- The first move starts the store at the oldest stored day, read under the lock so no writer is missed.
CREATE OR REPLACE FUNCTION device_sensor.fn_numeric_total_move(
    p_threshold       TIMESTAMPTZ,
    p_lock_timeout_ms INTEGER
)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
AS $$
DECLARE
    v_threshold TIMESTAMPTZ;
BEGIN
    PERFORM set_config('lock_timeout', p_lock_timeout_ms::TEXT, TRUE);
    PERFORM pg_advisory_xact_lock(device_sensor.fn_numeric_total_lock_key());
    IF (SELECT w.threshold IS NULL FROM device_sensor.numeric_total_watermark w) THEN
        SELECT LEAST(p_threshold, date_trunc('day', min(n.bucket) AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')
          INTO v_threshold
          FROM device_sensor.numeric_15min n;
        UPDATE device_sensor.numeric_total_watermark
           SET threshold = COALESCE(v_threshold, p_threshold), complete_to = COALESCE(v_threshold, p_threshold);
    ELSE
        UPDATE device_sensor.numeric_total_watermark SET threshold = GREATEST(threshold, p_threshold);
    END IF;
    SELECT w.threshold INTO v_threshold FROM device_sensor.numeric_total_watermark w;
    RETURN v_threshold;
END;
$$;

-- Rows stored before the threshold passed them were never logged; this logs their device-days.
-- Run after the move commits: every writer that missed the new threshold has committed by then.
CREATE OR REPLACE FUNCTION device_sensor.fn_numeric_total_seed()
RETURNS INTEGER
LANGUAGE plpgsql
AS $$
DECLARE
    v_from  TIMESTAMPTZ;
    v_to    TIMESTAMPTZ;
    v_count INTEGER;
BEGIN
    SELECT w.complete_to, w.threshold INTO v_from, v_to FROM device_sensor.numeric_total_watermark w;
    INSERT INTO device_sensor.numeric_total_log (device, day)
    SELECT DISTINCT n.device, (n.bucket AT TIME ZONE 'UTC')::DATE
      FROM device_sensor.numeric_15min n
     WHERE n.bucket >= v_from AND n.bucket < v_to;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    UPDATE device_sensor.numeric_total_watermark SET complete_to = GREATEST(complete_to, v_to);
    RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION device_sensor.fn_numeric_total_status()
RETURNS TABLE (threshold TIMESTAMPTZ, complete_to TIMESTAMPTZ)
LANGUAGE sql
STABLE
AS $$
    SELECT w.threshold, w.complete_to FROM device_sensor.numeric_total_watermark w;
$$;

-- Each organization's newest days in turn, so one tenant's backlog cannot starve the others.
CREATE OR REPLACE FUNCTION device_sensor.fn_numeric_total_log_batch(p_limit INTEGER)
RETURNS TABLE (ids BIGINT[], device INTEGER, day TEXT)
LANGUAGE sql
STABLE
AS $$
    SELECT g.ids, g.device, to_char(g.day, 'YYYY-MM-DD')
      FROM (SELECT array_agg(l.id) AS ids, l.device, l.day,
                   row_number() OVER (PARTITION BY d.organization_id ORDER BY l.day DESC, l.device) AS turn
              FROM device_sensor.numeric_total_log l
              LEFT JOIN device.list d ON d.id = l.device
             GROUP BY l.device, l.day, d.organization_id) g
     ORDER BY g.turn, g.day DESC, g.device
     LIMIT p_limit;
$$;

-- One transaction per batch; only the log ids read are deleted, so a write after the read is rebuilt again.
-- Lifts the decompress cap: a late row can rebuild an hour in a compressed chunk.
CREATE OR REPLACE FUNCTION device_sensor.fn_numeric_total_rebuild(
    p_devices INTEGER[],
    p_days    DATE[],
    p_log_ids BIGINT[]
)
RETURNS TABLE (rows_written INTEGER)
LANGUAGE plpgsql
SET timescaledb.max_tuples_decompressed_per_dml_transaction TO '0'
AS $$
DECLARE
    v_written INTEGER;
    v_count   INTEGER;
    v_from    TIMESTAMPTZ := (SELECT min(d) FROM unnest(p_days) d)::TIMESTAMP AT TIME ZONE 'UTC';
    v_to      TIMESTAMPTZ := (SELECT max(d) + 1 FROM unnest(p_days) d)::TIMESTAMP AT TIME ZONE 'UTC';
BEGIN
    -- unnest pads the shorter array with NULLs, which would delete log ids of days it never rebuilt.
    IF cardinality(p_devices) IS DISTINCT FROM cardinality(p_days) THEN
        RAISE EXCEPTION 'p_devices and p_days differ in length' USING ERRCODE = '22023';
    END IF;

    -- The outer range and device list let the planner skip chunks.
    DELETE FROM device_sensor.numeric_1h h
     USING unnest(p_devices, p_days) r(device, day)
     WHERE h.device = ANY(p_devices) AND h.bucket >= v_from AND h.bucket < v_to
       AND h.device = r.device
       AND h.bucket >= r.day::TIMESTAMP AT TIME ZONE 'UTC'
       AND h.bucket < (r.day + 1)::TIMESTAMP AT TIME ZONE 'UTC';

    DELETE FROM device_sensor.numeric_1d d
     USING unnest(p_devices, p_days) r(device, day)
     WHERE d.device = r.device
       AND d.bucket = r.day::TIMESTAMP AT TIME ZONE 'UTC';

    -- The day rows come from the hour rows just written, so numeric_1h is never read back.
    WITH h AS (
        INSERT INTO device_sensor.numeric_1h (bucket, device, source, kind, channel, sum_val, sample_count, min_val, max_val)
        SELECT time_bucket('1 hour', n.bucket), n.device, n.source, n.kind, n.channel,
               sum(n.sum_val), sum(n.sample_count)::BIGINT, min(n.min_val), max(n.max_val)
          FROM (SELECT DISTINCT u.device, u.day FROM unnest(p_devices, p_days) u(device, day)) r
         -- One index range per (device, day); OFFSET 0 stops the planner from turning it into a scan of every chunk.
         CROSS JOIN LATERAL (
               SELECT * FROM device_sensor.numeric_15min x
                WHERE x.device = r.device
                  AND x.bucket >= r.day::TIMESTAMP AT TIME ZONE 'UTC'
                  AND x.bucket < (r.day + 1)::TIMESTAMP AT TIME ZONE 'UTC'
               OFFSET 0) n
         GROUP BY 1, 2, 3, 4, 5
        RETURNING *
    ), d AS (
        INSERT INTO device_sensor.numeric_1d (bucket, device, source, kind, channel, sum_val, sample_count, min_val, max_val)
        SELECT time_bucket('1 day', h.bucket), h.device, h.source, h.kind, h.channel,
               sum(h.sum_val), sum(h.sample_count)::BIGINT, min(h.min_val), max(h.max_val)
          FROM h
         GROUP BY 1, 2, 3, 4, 5
        RETURNING 1
    )
    SELECT (SELECT count(*) FROM h) + (SELECT count(*) FROM d) INTO v_written;

    DELETE FROM device_sensor.numeric_1mo m
     USING unnest(p_devices, p_days) r(device, day)
     WHERE m.device = r.device
       AND m.bucket = date_trunc('month', r.day::TIMESTAMP) AT TIME ZONE 'UTC';

    INSERT INTO device_sensor.numeric_1mo (bucket, device, source, kind, channel, sum_val, sample_count, min_val, max_val)
    SELECT time_bucket('1 month', d.bucket), d.device, d.source, d.kind, d.channel,
           sum(d.sum_val), sum(d.sample_count)::BIGINT, min(d.min_val), max(d.max_val)
      FROM (SELECT DISTINCT u.device, date_trunc('month', u.day::TIMESTAMP) AS month
              FROM unnest(p_devices, p_days) u(device, day)) r
      JOIN device_sensor.numeric_1d d
        ON d.device = r.device
       AND d.bucket >= r.month AT TIME ZONE 'UTC'
       AND d.bucket < (r.month + INTERVAL '1 month') AT TIME ZONE 'UTC'
     GROUP BY 1, 2, 3, 4, 5;
    GET DIAGNOSTICS v_count = ROW_COUNT;

    DELETE FROM device_sensor.numeric_total_log WHERE id = ANY(p_log_ids);

    RETURN QUERY SELECT v_written + v_count;
END;
$$;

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
--------------DOWN
SET search_path TO public;

DROP FUNCTION IF EXISTS device_sensor.fn_numeric_totals_history(VARCHAR, INTEGER[], VARCHAR, VARCHAR, TIMESTAMPTZ, TIMESTAMPTZ, INTERVAL, INTEGER, INTEGER);
DROP FUNCTION IF EXISTS device_sensor.fn_numeric_total_rebuild(INTEGER[], DATE[], BIGINT[]);
DROP FUNCTION IF EXISTS device_sensor.fn_numeric_total_log_batch(INTEGER);
DROP FUNCTION IF EXISTS device_sensor.fn_numeric_total_status();
DROP FUNCTION IF EXISTS device_sensor.fn_numeric_total_seed();
DROP FUNCTION IF EXISTS device_sensor.fn_numeric_total_move(TIMESTAMPTZ, INTEGER);
DROP TRIGGER IF EXISTS trg_numeric_total_deleted ON device_sensor.numeric_15min;
DROP FUNCTION IF EXISTS device_sensor.fn_numeric_total_log_deleted();

CREATE OR REPLACE FUNCTION device_sensor.fn_append_numeric_15min(
    p_device  INT[],
    p_source  VARCHAR(12)[],
    p_kind    VARCHAR(24)[],
    p_channel SMALLINT[],
    p_ts      BIGINT[],
    p_val     REAL[]
)
RETURNS void
LANGUAGE sql
SET timescaledb.max_tuples_decompressed_per_dml_transaction TO '0'
AS
$$
    INSERT INTO device_sensor.numeric_15min
        (bucket, device, source, kind, channel,
         sum_val, sample_count, min_val, max_val)
    SELECT
        time_bucket(INTERVAL '15 min', to_timestamp(u._ts)),
        u.device, u.source, u.kind, u.channel,
        SUM(u.val::DOUBLE PRECISION),
        COUNT(*),
        MIN(u.val::DOUBLE PRECISION),
        MAX(u.val::DOUBLE PRECISION)
    FROM unnest(p_device, p_source, p_kind, p_channel, p_ts, p_val)
         AS u(device, source, kind, channel, _ts, val)
    GROUP BY 1, u.device, u.source, u.kind, u.channel
    ON CONFLICT (bucket, device, source, kind, channel) DO UPDATE
    SET sum_val      = device_sensor.numeric_15min.sum_val + EXCLUDED.sum_val,
        sample_count = device_sensor.numeric_15min.sample_count + EXCLUDED.sample_count,
        min_val      = LEAST(device_sensor.numeric_15min.min_val, EXCLUDED.min_val),
        max_val      = GREATEST(device_sensor.numeric_15min.max_val, EXCLUDED.max_val);
$$;

DROP FUNCTION IF EXISTS device_sensor.fn_numeric_total_lock_key();
DROP TABLE IF EXISTS device_sensor.numeric_total_watermark;
DROP TABLE IF EXISTS device_sensor.numeric_total_log;
DROP TABLE IF EXISTS device_sensor.numeric_1mo;
DROP TABLE IF EXISTS device_sensor.numeric_1d;
DROP TABLE IF EXISTS device_sensor.numeric_1h;
