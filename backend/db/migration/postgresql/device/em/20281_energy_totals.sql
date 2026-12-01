--------------UP
-- Stored hourly, daily and monthly energy totals and the hourly power peak, rebuilt per (device, UTC day) like the stored billing-day cost (20266).
SET search_path TO device_em, public;

-- Same key and value columns as energy_15min; device leads the key because reads and rebuilds go by device.
CREATE TABLE IF NOT EXISTS device_em.energy_1h (
    bucket            TIMESTAMPTZ      NOT NULL,
    device            INTEGER          NOT NULL,
    tag               VARCHAR(30)      NOT NULL,
    domain            VARCHAR(16)      NOT NULL,
    phase             VARCHAR(1),
    channel           SMALLINT,
    commodity         VARCHAR(12)      NOT NULL,
    electrical_source VARCHAR(16),
    sum_val           DOUBLE PRECISION NOT NULL,
    sample_count      BIGINT           NOT NULL,
    min_val           DOUBLE PRECISION,
    max_val           DOUBLE PRECISION
);

SELECT create_hypertable('device_em.energy_1h', 'bucket', chunk_time_interval => INTERVAL '7 days', if_not_exists => TRUE);

CREATE UNIQUE INDEX IF NOT EXISTS device_em__energy_1h_key
    ON device_em.energy_1h (device, tag, bucket, domain, phase, channel) NULLS NOT DISTINCT;

ALTER TABLE device_em.energy_1h SET (timescaledb.compress = TRUE, timescaledb.compress_segmentby = 'device, tag', timescaledb.compress_orderby = 'bucket');

SELECT add_compression_policy('device_em.energy_1h', compress_after => INTERVAL '7 days', if_not_exists => TRUE);

-- Plain tables: 24 and about 730 times fewer rows than the hourly one, so chunks and compression buy little.
CREATE TABLE IF NOT EXISTS device_em.energy_1d (LIKE device_em.energy_1h);
CREATE UNIQUE INDEX IF NOT EXISTS device_em__energy_1d_key
    ON device_em.energy_1d (device, tag, bucket, domain, phase, channel) NULLS NOT DISTINCT;

CREATE TABLE IF NOT EXISTS device_em.energy_1mo (LIKE device_em.energy_1h);
CREATE UNIQUE INDEX IF NOT EXISTS device_em__energy_1mo_key
    ON device_em.energy_1mo (device, tag, bucket, domain, phase, channel) NULLS NOT DISTINCT;

-- Highest device total power in the hour, kept after raw retention trims the readings it came from.
CREATE TABLE IF NOT EXISTS device_em.power_peak_1h (
    device INTEGER          NOT NULL,
    bucket TIMESTAMPTZ      NOT NULL,
    peak_w DOUBLE PRECISION NOT NULL,
    PRIMARY KEY (device, bucket)
);

-- Append only: the job deletes exactly the ids it read, so a row committed later is never lost.
CREATE TABLE IF NOT EXISTS device_em.energy_total_log (
    id     BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    device INTEGER NOT NULL,
    day    DATE    NOT NULL
);
CREATE INDEX IF NOT EXISTS device_em__energy_total_log_device ON device_em.energy_total_log (device, day);

-- threshold: writes to buckets before it are logged. complete_to: every bucket before it is stored or logged.
CREATE TABLE IF NOT EXISTS device_em.energy_total_watermark (
    singleton   BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
    stored_from TIMESTAMPTZ,
    threshold   TIMESTAMPTZ,
    complete_to TIMESTAMPTZ,
    version     BIGINT NOT NULL DEFAULT 0
);
INSERT INTO device_em.energy_total_watermark (singleton) VALUES (TRUE) ON CONFLICT DO NOTHING;

-- Writers hold this lock shared; the job takes it alone to move the threshold, so no write slips between.
CREATE OR REPLACE FUNCTION device_em.fn_energy_total_lock_key()
RETURNS BIGINT
LANGUAGE sql
IMMUTABLE
AS $$
    SELECT hashtext('device_em.energy_total_threshold')::BIGINT;
$$;

-- Under a frozen snapshot the threshold read can be old, so such a writer logs every row.
CREATE OR REPLACE FUNCTION device_em.fn_energy_total_log_changed()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    v_threshold TIMESTAMPTZ;
BEGIN
    PERFORM pg_advisory_xact_lock_shared(device_em.fn_energy_total_lock_key());
    SELECT w.threshold INTO v_threshold FROM device_em.energy_total_watermark w;
    INSERT INTO device_em.energy_total_log (device, day)
    SELECT DISTINCT c.device, (c.bucket AT TIME ZONE 'UTC')::DATE
      FROM changed c
     WHERE c.bucket < v_threshold OR current_setting('transaction_isolation') <> 'read committed';
    RETURN NULL;
END;
$$;

-- Hypertables have no DELETE transition tables, so deletes log row by row.
CREATE OR REPLACE FUNCTION device_em.fn_energy_total_log_deleted()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    PERFORM pg_advisory_xact_lock_shared(device_em.fn_energy_total_lock_key());
    IF OLD.bucket < (SELECT w.threshold FROM device_em.energy_total_watermark w)
       OR current_setting('transaction_isolation') <> 'read committed' THEN
        INSERT INTO device_em.energy_total_log (device, day)
        VALUES (OLD.device, (OLD.bucket AT TIME ZONE 'UTC')::DATE);
    END IF;
    RETURN NULL;
END;
$$;

-- An emptied rollup empties the totals; peaks come from raw readings, so they stay. The version bump fails a running rebuild.
CREATE OR REPLACE FUNCTION device_em.fn_energy_total_reset()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    TRUNCATE device_em.energy_1h, device_em.energy_1d, device_em.energy_1mo;
    UPDATE device_em.energy_total_watermark
       SET complete_to = stored_from, version = version + 1;
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_energy_total_inserted ON device_em.energy_15min;
CREATE TRIGGER trg_energy_total_inserted
AFTER INSERT ON device_em.energy_15min
REFERENCING NEW TABLE AS changed
FOR EACH STATEMENT EXECUTE FUNCTION device_em.fn_energy_total_log_changed();

DROP TRIGGER IF EXISTS trg_energy_total_updated ON device_em.energy_15min;
CREATE TRIGGER trg_energy_total_updated
AFTER UPDATE ON device_em.energy_15min
REFERENCING NEW TABLE AS changed
FOR EACH STATEMENT EXECUTE FUNCTION device_em.fn_energy_total_log_changed();

DROP TRIGGER IF EXISTS trg_energy_total_deleted ON device_em.energy_15min;
CREATE TRIGGER trg_energy_total_deleted
AFTER DELETE ON device_em.energy_15min
FOR EACH ROW EXECUTE FUNCTION device_em.fn_energy_total_log_deleted();

DROP TRIGGER IF EXISTS trg_energy_total_truncated ON device_em.energy_15min;
CREATE TRIGGER trg_energy_total_truncated
AFTER TRUNCATE ON device_em.energy_15min
FOR EACH STATEMENT EXECUTE FUNCTION device_em.fn_energy_total_reset();

-- Waits for writers in flight, then moves the threshold; a writer after it sees the new value and logs.
CREATE OR REPLACE FUNCTION device_em.fn_energy_total_move_threshold(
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
    PERFORM pg_advisory_xact_lock(device_em.fn_energy_total_lock_key());
    UPDATE device_em.energy_total_watermark
       SET threshold = GREATEST(COALESCE(threshold, p_threshold), p_threshold)
    RETURNING threshold INTO v_threshold;
    RETURN v_threshold;
END;
$$;

-- Rows already stored when the threshold passed them were never logged; this logs their device-days.
-- Run after the move commits: every writer that missed the new threshold has committed by then.
CREATE OR REPLACE FUNCTION device_em.fn_energy_total_seed(p_from TIMESTAMPTZ, p_to TIMESTAMPTZ)
RETURNS INTEGER
LANGUAGE sql
AS $$
    WITH seeded AS (
        INSERT INTO device_em.energy_total_log (device, day)
        SELECT DISTINCT e.device, (e.bucket AT TIME ZONE 'UTC')::DATE
          FROM device_em.energy_15min e
         WHERE e.bucket >= p_from AND e.bucket < p_to
        RETURNING 1
    )
    SELECT count(*)::INTEGER FROM seeded;
$$;

-- The first run starts the store at the horizon; a started store keeps its bounds.
CREATE OR REPLACE FUNCTION device_em.fn_energy_total_start(p_stored_from TIMESTAMPTZ)
RETURNS VOID
LANGUAGE sql
AS $$
    UPDATE device_em.energy_total_watermark
       SET stored_from = p_stored_from, threshold = p_stored_from,
           complete_to = p_stored_from, version = version + 1
     WHERE stored_from IS NULL;
$$;

CREATE OR REPLACE FUNCTION device_em.fn_energy_total_status()
RETURNS TABLE (stored_from TIMESTAMPTZ, threshold TIMESTAMPTZ, complete_to TIMESTAMPTZ, version BIGINT, log_rows BIGINT)
LANGUAGE sql
STABLE
AS $$
    SELECT w.stored_from, w.threshold, w.complete_to, w.version,
           (SELECT count(*) FROM device_em.energy_total_log)
      FROM device_em.energy_total_watermark w;
$$;

-- Each organization's newest days in turn, so one tenant's backlog cannot starve the others.
CREATE OR REPLACE FUNCTION device_em.fn_energy_total_log_batch(p_limit INTEGER)
RETURNS TABLE (ids BIGINT[], device INTEGER, day TEXT)
LANGUAGE sql
STABLE
AS $$
    SELECT g.ids, g.device, to_char(g.day, 'YYYY-MM-DD')
      FROM (SELECT array_agg(l.id) AS ids, l.device, l.day,
                   row_number() OVER (PARTITION BY d.organization_id ORDER BY l.day DESC, l.device) AS turn
              FROM device_em.energy_total_log l
              LEFT JOIN device.list d ON d.id = l.device
             GROUP BY l.device, l.day, d.organization_id) g
     ORDER BY g.turn, g.day DESC, g.device
     LIMIT p_limit;
$$;

-- One transaction per batch: the version check makes a second job's rebuild fail, and only the read log ids are deleted.
CREATE OR REPLACE FUNCTION device_em.fn_energy_total_rebuild(
    p_devices     INTEGER[],
    p_days        DATE[],
    p_log_ids     BIGINT[],
    p_version     BIGINT,
    p_complete_to TIMESTAMPTZ
)
RETURNS TABLE (committed BOOLEAN, rows_written INTEGER)
LANGUAGE plpgsql
AS $$
DECLARE
    v_written INTEGER := 0;
    v_count   INTEGER;
    v_from    TIMESTAMPTZ := (SELECT min(d) FROM unnest(p_days) d)::TIMESTAMP AT TIME ZONE 'UTC';
    v_to      TIMESTAMPTZ := (SELECT max(d) + 1 FROM unnest(p_days) d)::TIMESTAMP AT TIME ZONE 'UTC';
BEGIN
    -- unnest pads the shorter array with NULLs, which would delete log ids of days it never rebuilt.
    IF cardinality(p_devices) IS DISTINCT FROM cardinality(p_days) THEN
        RAISE EXCEPTION 'p_devices and p_days differ in length' USING ERRCODE = '22023';
    END IF;
    UPDATE device_em.energy_total_watermark
       SET version = version + 1,
           complete_to = GREATEST(complete_to, p_complete_to)
     WHERE version = p_version;
    IF NOT FOUND THEN
        RETURN QUERY SELECT FALSE, 0;
        RETURN;
    END IF;

    -- The outer range and device list let the planner skip chunks; without them it scans every chunk of the table.
    DELETE FROM device_em.energy_1h h
     USING unnest(p_devices, p_days) r(device, day)
     WHERE h.device = ANY(p_devices) AND h.bucket >= v_from AND h.bucket < v_to
       AND h.device = r.device
       AND h.bucket >= r.day::TIMESTAMP AT TIME ZONE 'UTC'
       AND h.bucket < (r.day + 1)::TIMESTAMP AT TIME ZONE 'UTC';

    DELETE FROM device_em.energy_1d d
     USING unnest(p_devices, p_days) r(device, day)
     WHERE d.device = r.device
       AND d.bucket = r.day::TIMESTAMP AT TIME ZONE 'UTC';

    -- The day totals come from the hour rows just written, so energy_1h is never read back.
    WITH h AS (
        INSERT INTO device_em.energy_1h (
            bucket, device, tag, domain, phase, channel, commodity, electrical_source,
            sum_val, sample_count, min_val, max_val)
        SELECT time_bucket('1 hour', e.bucket), e.device, e.tag, e.domain, e.phase, e.channel,
               e.commodity, e.electrical_source,
               sum(e.sum_val), sum(e.sample_count)::BIGINT, min(e.min_val), max(e.max_val)
          FROM (SELECT DISTINCT u.device, u.day FROM unnest(p_devices, p_days) u(device, day)) r
         -- One index range per (device, day); OFFSET 0 stops the planner from turning it into a scan of every chunk.
         CROSS JOIN LATERAL (
               SELECT * FROM device_em.energy_15min x
                WHERE x.device = r.device
                  AND x.bucket >= r.day::TIMESTAMP AT TIME ZONE 'UTC'
                  AND x.bucket < (r.day + 1)::TIMESTAMP AT TIME ZONE 'UTC'
               OFFSET 0) e
         GROUP BY 1, 2, 3, 4, 5, 6, 7, 8
        RETURNING *
    ), d AS (
        INSERT INTO device_em.energy_1d (
            bucket, device, tag, domain, phase, channel, commodity, electrical_source,
            sum_val, sample_count, min_val, max_val)
        SELECT time_bucket('1 day', h.bucket), h.device, h.tag, h.domain, h.phase, h.channel,
               h.commodity, h.electrical_source,
               sum(h.sum_val), sum(h.sample_count)::BIGINT, min(h.min_val), max(h.max_val)
          FROM h
         GROUP BY 1, 2, 3, 4, 5, 6, 7, 8
        RETURNING 1
    )
    SELECT (SELECT count(*) FROM h) + (SELECT count(*) FROM d) INTO v_count;
    v_written := v_written + v_count;

    DELETE FROM device_em.energy_1mo m
     USING unnest(p_devices, p_days) r(device, day)
     WHERE m.device = r.device
       AND m.bucket = date_trunc('month', r.day::TIMESTAMP) AT TIME ZONE 'UTC';

    INSERT INTO device_em.energy_1mo (
        bucket, device, tag, domain, phase, channel, commodity, electrical_source,
        sum_val, sample_count, min_val, max_val)
    SELECT time_bucket('1 month', d.bucket), d.device, d.tag, d.domain, d.phase, d.channel,
           d.commodity, d.electrical_source,
           sum(d.sum_val), sum(d.sample_count)::BIGINT, min(d.min_val), max(d.max_val)
      FROM (SELECT DISTINCT u.device, date_trunc('month', u.day::TIMESTAMP) AS month
              FROM unnest(p_devices, p_days) u(device, day)) r
      JOIN device_em.energy_1d d
        ON d.device = r.device
       AND d.bucket >= r.month AT TIME ZONE 'UTC'
       AND d.bucket < (r.month + INTERVAL '1 month') AT TIME ZONE 'UTC'
     GROUP BY 1, 2, 3, 4, 5, 6, 7, 8;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_written := v_written + v_count;

    -- Hours with no raw readings left keep their stored peak.
    INSERT INTO device_em.power_peak_1h (device, bucket, peak_w)
    SELECT r.device, time_bucket('1 hour', i.ts), max(i.watts)
      FROM (SELECT DISTINCT u.device, u.day FROM unnest(p_devices, p_days) u(device, day)) r
     CROSS JOIN LATERAL device_em.fn_power_instant(
               ARRAY[r.device], r.day::TIMESTAMP AT TIME ZONE 'UTC',
               (r.day + 1)::TIMESTAMP AT TIME ZONE 'UTC', 'power', 'total_power') i
     GROUP BY 1, 2
    ON CONFLICT (device, bucket) DO UPDATE SET peak_w = EXCLUDED.peak_w;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_written := v_written + v_count;

    DELETE FROM device_em.energy_total_log WHERE id = ANY(p_log_ids);

    RETURN QUERY SELECT TRUE, v_written;
END;
$$;
--------------DOWN
SET search_path TO device_em, public;

DROP FUNCTION IF EXISTS device_em.fn_energy_total_rebuild(INTEGER[], DATE[], BIGINT[], BIGINT, TIMESTAMPTZ);
DROP FUNCTION IF EXISTS device_em.fn_energy_total_log_batch(INTEGER);
DROP FUNCTION IF EXISTS device_em.fn_energy_total_status();
DROP FUNCTION IF EXISTS device_em.fn_energy_total_seed(TIMESTAMPTZ, TIMESTAMPTZ);
DROP FUNCTION IF EXISTS device_em.fn_energy_total_start(TIMESTAMPTZ);
DROP FUNCTION IF EXISTS device_em.fn_energy_total_move_threshold(TIMESTAMPTZ, INTEGER);
DROP TRIGGER IF EXISTS trg_energy_total_truncated ON device_em.energy_15min;
DROP TRIGGER IF EXISTS trg_energy_total_deleted ON device_em.energy_15min;
DROP TRIGGER IF EXISTS trg_energy_total_updated ON device_em.energy_15min;
DROP TRIGGER IF EXISTS trg_energy_total_inserted ON device_em.energy_15min;
DROP FUNCTION IF EXISTS device_em.fn_energy_total_reset();
DROP FUNCTION IF EXISTS device_em.fn_energy_total_log_deleted();
DROP FUNCTION IF EXISTS device_em.fn_energy_total_log_changed();
DROP FUNCTION IF EXISTS device_em.fn_energy_total_lock_key();
DROP TABLE IF EXISTS device_em.energy_total_watermark;
DROP TABLE IF EXISTS device_em.energy_total_log;
DROP TABLE IF EXISTS device_em.power_peak_1h;
DROP TABLE IF EXISTS device_em.energy_1mo;
DROP TABLE IF EXISTS device_em.energy_1d;
DROP TABLE IF EXISTS device_em.energy_1h;
