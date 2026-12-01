--------------UP
-- Stored cost per channel per billing day, derived from the 15-minute rollup and rebuildable (decision energy-cost-day-store).
SET search_path TO device_em, public;

-- Amounts are integers at 10^12 (rounding rule R); the day is the billing zone's, with its exact UTC bounds.
CREATE TABLE IF NOT EXISTS device_em.energy_cost_day (
    device           INTEGER     NOT NULL,
    channel          SMALLINT,
    day_start        TIMESTAMPTZ NOT NULL,
    day_end          TIMESTAMPTZ NOT NULL,
    zone             VARCHAR(64) NOT NULL,
    -- 0 priced; 1 the reader prices it live (block, estimated price, pricing error).
    state            SMALLINT    NOT NULL CHECK (state IN (0, 1)),
    import_tariff_id INTEGER,
    export_tariff_id INTEGER,
    identity         BYTEA       NOT NULL,
    first_bucket     TIMESTAMPTZ NOT NULL,
    bucket_rows      INTEGER     NOT NULL,
    returned_rows    INTEGER     NOT NULL,
    consumption      NUMERIC     NOT NULL,
    returned         NUMERIC     NOT NULL,
    cost             NUMERIC     NOT NULL,
    day_cost         NUMERIC     NOT NULL,
    night_cost       NUMERIC     NOT NULL,
    export_credit    NUMERIC     NOT NULL,
    built_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (day_end > day_start)
) WITH (fillfactor = 70);

CREATE UNIQUE INDEX IF NOT EXISTS device_em__energy_cost_day_key
    ON device_em.energy_cost_day (device, channel, day_start) NULLS NOT DISTINCT;

-- Append only: the job deletes exactly the ids it read, so a row committed later is never lost.
CREATE TABLE IF NOT EXISTS device_em.energy_cost_log (
    id     BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    device INTEGER NOT NULL,
    day    DATE    NOT NULL
);
CREATE INDEX IF NOT EXISTS device_em__energy_cost_log_device ON device_em.energy_cost_log (device, day);

CREATE TABLE IF NOT EXISTS device_em.energy_cost_price_log (
    id        BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tariff_id INTEGER     NOT NULL,
    from_ts   TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS device_em__energy_cost_price_log_tariff ON device_em.energy_cost_price_log (tariff_id);

-- threshold: writes to buckets before it are logged. complete_to: every bucket before it is stored or logged.
CREATE TABLE IF NOT EXISTS device_em.energy_cost_watermark (
    singleton   BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
    stored_from TIMESTAMPTZ,
    threshold   TIMESTAMPTZ,
    complete_to TIMESTAMPTZ,
    version     BIGINT NOT NULL DEFAULT 0
);
INSERT INTO device_em.energy_cost_watermark (singleton) VALUES (TRUE) ON CONFLICT DO NOTHING;

-- Writers hold this lock shared; the job takes it alone to move the threshold, so no write slips between.
CREATE OR REPLACE FUNCTION device_em.fn_energy_cost_lock_key()
RETURNS BIGINT
LANGUAGE sql
IMMUTABLE
AS $$
    SELECT hashtext('device_em.energy_cost_threshold')::BIGINT;
$$;

-- Under a frozen snapshot the threshold read can be old, so such a writer logs every row.
CREATE OR REPLACE FUNCTION device_em.fn_energy_cost_log_changed()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    v_threshold TIMESTAMPTZ;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM changed c WHERE c.tag IN ('total_act_energy', 'total_act_ret_energy')) THEN
        RETURN NULL;
    END IF;
    PERFORM pg_advisory_xact_lock_shared(device_em.fn_energy_cost_lock_key());
    SELECT w.threshold INTO v_threshold FROM device_em.energy_cost_watermark w;
    INSERT INTO device_em.energy_cost_log (device, day)
    SELECT DISTINCT c.device, (c.bucket AT TIME ZONE 'UTC')::DATE
      FROM changed c
     WHERE c.tag IN ('total_act_energy', 'total_act_ret_energy')
       AND (c.bucket < v_threshold OR current_setting('transaction_isolation') <> 'read committed');
    RETURN NULL;
END;
$$;

-- Hypertables have no DELETE transition tables, so deletes log row by row.
CREATE OR REPLACE FUNCTION device_em.fn_energy_cost_log_deleted()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    PERFORM pg_advisory_xact_lock_shared(device_em.fn_energy_cost_lock_key());
    IF OLD.bucket < (SELECT w.threshold FROM device_em.energy_cost_watermark w)
       OR current_setting('transaction_isolation') <> 'read committed' THEN
        INSERT INTO device_em.energy_cost_log (device, day)
        VALUES (OLD.device, (OLD.bucket AT TIME ZONE 'UTC')::DATE);
    END IF;
    RETURN NULL;
END;
$$;

-- An emptied rollup empties the store; the version bump makes a running job's commit fail.
CREATE OR REPLACE FUNCTION device_em.fn_energy_cost_reset()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    DELETE FROM device_em.energy_cost_day;
    UPDATE device_em.energy_cost_watermark
       SET complete_to = stored_from, version = version + 1;
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_energy_cost_inserted ON device_em.energy_15min;
CREATE TRIGGER trg_energy_cost_inserted
AFTER INSERT ON device_em.energy_15min
REFERENCING NEW TABLE AS changed
FOR EACH STATEMENT EXECUTE FUNCTION device_em.fn_energy_cost_log_changed();

DROP TRIGGER IF EXISTS trg_energy_cost_updated ON device_em.energy_15min;
CREATE TRIGGER trg_energy_cost_updated
AFTER UPDATE ON device_em.energy_15min
REFERENCING NEW TABLE AS changed
FOR EACH STATEMENT EXECUTE FUNCTION device_em.fn_energy_cost_log_changed();

DROP TRIGGER IF EXISTS trg_energy_cost_deleted ON device_em.energy_15min;
CREATE TRIGGER trg_energy_cost_deleted
AFTER DELETE ON device_em.energy_15min
FOR EACH ROW
WHEN (OLD.tag IN ('total_act_energy', 'total_act_ret_energy'))
EXECUTE FUNCTION device_em.fn_energy_cost_log_deleted();

DROP TRIGGER IF EXISTS trg_energy_cost_truncated ON device_em.energy_15min;
CREATE TRIGGER trg_energy_cost_truncated
AFTER TRUNCATE ON device_em.energy_15min
FOR EACH STATEMENT EXECUTE FUNCTION device_em.fn_energy_cost_reset();

-- A live price prices every bucket from its time on, so stored days from there are rebuilt.
CREATE OR REPLACE FUNCTION device_em.fn_energy_cost_price_inserted()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    INSERT INTO device_em.energy_cost_price_log (tariff_id, from_ts)
    SELECT c.tariff_id, min(c.ts) FROM changed c GROUP BY c.tariff_id;
    RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION device_em.fn_energy_cost_price_updated()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    INSERT INTO device_em.energy_cost_price_log (tariff_id, from_ts)
    SELECT x.tariff_id, min(x.ts)
      FROM (SELECT c.tariff_id, c.ts FROM changed c
            UNION ALL
            SELECT b.tariff_id, b.ts FROM before b) x
     GROUP BY x.tariff_id;
    RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION device_em.fn_energy_cost_price_deleted()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    INSERT INTO device_em.energy_cost_price_log (tariff_id, from_ts) VALUES (OLD.tariff_id, OLD.ts);
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_energy_cost_price_inserted ON organization.tariff_live_price;
CREATE TRIGGER trg_energy_cost_price_inserted
AFTER INSERT ON organization.tariff_live_price
REFERENCING NEW TABLE AS changed
FOR EACH STATEMENT EXECUTE FUNCTION device_em.fn_energy_cost_price_inserted();

DROP TRIGGER IF EXISTS trg_energy_cost_price_updated ON organization.tariff_live_price;
CREATE TRIGGER trg_energy_cost_price_updated
AFTER UPDATE ON organization.tariff_live_price
REFERENCING OLD TABLE AS before NEW TABLE AS changed
FOR EACH STATEMENT EXECUTE FUNCTION device_em.fn_energy_cost_price_updated();

DROP TRIGGER IF EXISTS trg_energy_cost_price_deleted ON organization.tariff_live_price;
CREATE TRIGGER trg_energy_cost_price_deleted
AFTER DELETE ON organization.tariff_live_price
FOR EACH ROW EXECUTE FUNCTION device_em.fn_energy_cost_price_deleted();

-- Waits for writers in flight, then moves the threshold; a writer after it sees the new value and logs.
CREATE OR REPLACE FUNCTION device_em.fn_energy_cost_move_threshold(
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
    PERFORM pg_advisory_xact_lock(device_em.fn_energy_cost_lock_key());
    UPDATE device_em.energy_cost_watermark
       SET threshold = GREATEST(COALESCE(threshold, p_threshold), p_threshold)
    RETURNING threshold INTO v_threshold;
    RETURN v_threshold;
END;
$$;

-- The first run starts the store at the horizon; a started store keeps its bounds.
CREATE OR REPLACE FUNCTION device_em.fn_energy_cost_start(p_stored_from TIMESTAMPTZ)
RETURNS VOID
LANGUAGE sql
AS $$
    UPDATE device_em.energy_cost_watermark
       SET stored_from = p_stored_from, threshold = p_stored_from,
           complete_to = p_stored_from, version = version + 1
     WHERE stored_from IS NULL;
$$;

CREATE OR REPLACE FUNCTION device_em.fn_energy_cost_watermark()
RETURNS TABLE (stored_from TIMESTAMPTZ, threshold TIMESTAMPTZ, complete_to TIMESTAMPTZ, version BIGINT, log_rows BIGINT)
LANGUAGE sql
STABLE
AS $$
    SELECT w.stored_from, w.threshold, w.complete_to, w.version,
           (SELECT count(*) FROM device_em.energy_cost_log)
      FROM device_em.energy_cost_watermark w;
$$;

-- Newest days first, so a backlog rebuilds what dashboards read most.
CREATE OR REPLACE FUNCTION device_em.fn_energy_cost_log_batch(p_limit INTEGER)
RETURNS TABLE (ids BIGINT[], device INTEGER, day TEXT)
LANGUAGE sql
STABLE
AS $$
    SELECT array_agg(l.id), l.device, to_char(l.day, 'YYYY-MM-DD')
      FROM device_em.energy_cost_log l
     GROUP BY l.device, l.day
     ORDER BY l.day DESC, l.device
     LIMIT p_limit;
$$;

CREATE OR REPLACE FUNCTION device_em.fn_energy_cost_price_log_batch()
RETURNS TABLE (id BIGINT, tariff_id INTEGER, from_ts TIMESTAMPTZ)
LANGUAGE sql
STABLE
AS $$
    SELECT p.id, p.tariff_id, p.from_ts FROM device_em.energy_cost_price_log p ORDER BY p.id;
$$;

-- Custom devices stay out, so the represented-source filter never drops rows from the store.
CREATE OR REPLACE FUNCTION device_em.fn_energy_cost_job_devices()
RETURNS TABLE (device INTEGER, organization_id VARCHAR, external_id VARCHAR)
LANGUAGE sql
STABLE
AS $$
    SELECT l.id, l.organization_id, l.external_id
      FROM device.list l
     WHERE l.organization_id IS NOT NULL
       AND NOT EXISTS (
           SELECT 1 FROM device.virtual_energy_binding_projection b
            WHERE b.virtual_device_list_id = l.id);
$$;

CREATE OR REPLACE FUNCTION device_em.fn_energy_cost_identities()
RETURNS TABLE (device INTEGER, channel SMALLINT, identity BYTEA)
LANGUAGE sql
STABLE
AS $$
    SELECT DISTINCT d.device, d.channel, d.identity FROM device_em.energy_cost_day d;
$$;

-- One commit per run: the version check makes a second job's commit fail, so no bucket is added twice.
CREATE OR REPLACE FUNCTION device_em.fn_energy_cost_commit(
    p_version        BIGINT,
    p_complete_to    TIMESTAMPTZ,
    p_stored_from    TIMESTAMPTZ,
    p_rebuilt        JSONB,
    p_slices         JSONB,
    p_stale          JSONB,
    p_log_ids        BIGINT[],
    p_price_log_ids  BIGINT[]
)
RETURNS TABLE (committed BOOLEAN, rows_written INTEGER, days_logged INTEGER)
LANGUAGE plpgsql
AS $$
DECLARE
    v_written INTEGER := 0;
    v_logged  INTEGER := 0;
    v_count   INTEGER;
BEGIN
    IF NOT pg_try_advisory_xact_lock(hashtext('device_em.energy_cost_job')) THEN
        RETURN QUERY SELECT FALSE, 0, 0;
        RETURN;
    END IF;
    UPDATE device_em.energy_cost_watermark
       SET version = version + 1,
           complete_to = GREATEST(complete_to, p_complete_to),
           stored_from = GREATEST(stored_from, p_stored_from)
     WHERE version = p_version;
    IF NOT FOUND THEN
        RETURN QUERY SELECT FALSE, 0, 0;
        RETURN;
    END IF;

    -- Price changes seen: the stored days they reach are rebuilt by a later run.
    INSERT INTO device_em.energy_cost_log (device, day)
    SELECT DISTINCT d.device, g.day::DATE
      FROM device_em.energy_cost_price_log p
      JOIN device_em.energy_cost_day d
        ON p.tariff_id IN (d.import_tariff_id, d.export_tariff_id) AND p.from_ts < d.day_end
     CROSS JOIN LATERAL generate_series((d.day_start AT TIME ZONE 'UTC')::DATE,
                                        ((d.day_end - INTERVAL '1 microsecond') AT TIME ZONE 'UTC')::DATE,
                                        INTERVAL '1 day') g(day)
     WHERE p.id = ANY(p_price_log_ids);
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_logged := v_logged + v_count;
    DELETE FROM device_em.energy_cost_price_log WHERE id = ANY(p_price_log_ids);

    -- Channels whose tariffs or zone changed: every stored day is rebuilt by later runs.
    INSERT INTO device_em.energy_cost_log (device, day)
    SELECT DISTINCT d.device, g.day::DATE
      FROM jsonb_to_recordset(p_stale) s(device INTEGER, channel SMALLINT)
      JOIN device_em.energy_cost_day d
        ON d.device = s.device AND d.channel IS NOT DISTINCT FROM s.channel
     CROSS JOIN LATERAL generate_series((d.day_start AT TIME ZONE 'UTC')::DATE,
                                        ((d.day_end - INTERVAL '1 microsecond') AT TIME ZONE 'UTC')::DATE,
                                        INTERVAL '1 day') g(day);
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_logged := v_logged + v_count;

    DELETE FROM device_em.energy_cost_day d
     USING jsonb_to_recordset(p_rebuilt) r(device INTEGER, day DATE)
     WHERE d.device = r.device
       AND d.day_start < (r.day + 1)::TIMESTAMP AT TIME ZONE 'UTC'
       AND d.day_end > r.day::TIMESTAMP AT TIME ZONE 'UTC';

    INSERT INTO device_em.energy_cost_day (
        device, channel, day_start, day_end, zone, state, import_tariff_id, export_tariff_id,
        identity, first_bucket, bucket_rows, returned_rows, consumption, returned, cost,
        day_cost, night_cost, export_credit)
    SELECT s.device, s.channel, s.day_start, s.day_end, s.zone, s.state, s.import_tariff_id,
           s.export_tariff_id, decode(s.identity, 'hex'), s.first_bucket, s.bucket_rows, s.returned_rows,
           s.consumption, s.returned, s.cost, s.day_cost, s.night_cost, s.export_credit
      FROM jsonb_to_recordset(p_slices) s(
               mode TEXT, device INTEGER, channel SMALLINT, day_start TIMESTAMPTZ, day_end TIMESTAMPTZ,
               zone VARCHAR, state SMALLINT, import_tariff_id INTEGER, export_tariff_id INTEGER,
               identity TEXT, first_bucket TIMESTAMPTZ, bucket_rows INTEGER, returned_rows INTEGER,
               consumption NUMERIC, returned NUMERIC, cost NUMERIC, day_cost NUMERIC, night_cost NUMERIC,
               export_credit NUMERIC)
     WHERE s.mode = 'replace';
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_written := v_written + v_count;

    -- New buckets on a row priced under another identity would mix two prices: rebuild it instead.
    INSERT INTO device_em.energy_cost_log (device, day)
    SELECT DISTINCT s.device, g.day::DATE
      FROM jsonb_to_recordset(p_slices) s(mode TEXT, device INTEGER, channel SMALLINT,
                                          day_start TIMESTAMPTZ, day_end TIMESTAMPTZ, zone VARCHAR, identity TEXT)
      JOIN device_em.energy_cost_day d
        ON d.device = s.device AND d.channel IS NOT DISTINCT FROM s.channel AND d.day_start = s.day_start
     CROSS JOIN LATERAL generate_series((s.day_start AT TIME ZONE 'UTC')::DATE,
                                        ((s.day_end - INTERVAL '1 microsecond') AT TIME ZONE 'UTC')::DATE,
                                        INTERVAL '1 day') g(day)
     WHERE s.mode = 'add' AND (d.identity <> decode(s.identity, 'hex') OR d.zone <> s.zone OR d.day_end <> s.day_end);
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_logged := v_logged + v_count;

    INSERT INTO device_em.energy_cost_day AS d (
        device, channel, day_start, day_end, zone, state, import_tariff_id, export_tariff_id,
        identity, first_bucket, bucket_rows, returned_rows, consumption, returned, cost,
        day_cost, night_cost, export_credit)
    SELECT s.device, s.channel, s.day_start, s.day_end, s.zone, s.state, s.import_tariff_id,
           s.export_tariff_id, decode(s.identity, 'hex'), s.first_bucket, s.bucket_rows, s.returned_rows,
           s.consumption, s.returned, s.cost, s.day_cost, s.night_cost, s.export_credit
      FROM jsonb_to_recordset(p_slices) s(
               mode TEXT, device INTEGER, channel SMALLINT, day_start TIMESTAMPTZ, day_end TIMESTAMPTZ,
               zone VARCHAR, state SMALLINT, import_tariff_id INTEGER, export_tariff_id INTEGER,
               identity TEXT, first_bucket TIMESTAMPTZ, bucket_rows INTEGER, returned_rows INTEGER,
               consumption NUMERIC, returned NUMERIC, cost NUMERIC, day_cost NUMERIC, night_cost NUMERIC,
               export_credit NUMERIC)
     WHERE s.mode = 'add'
    ON CONFLICT (device, channel, day_start) DO UPDATE
       SET state = GREATEST(d.state, EXCLUDED.state),
           first_bucket = LEAST(d.first_bucket, EXCLUDED.first_bucket),
           bucket_rows = d.bucket_rows + EXCLUDED.bucket_rows,
           returned_rows = d.returned_rows + EXCLUDED.returned_rows,
           consumption = d.consumption + EXCLUDED.consumption,
           returned = d.returned + EXCLUDED.returned,
           cost = d.cost + EXCLUDED.cost,
           day_cost = d.day_cost + EXCLUDED.day_cost,
           night_cost = d.night_cost + EXCLUDED.night_cost,
           export_credit = d.export_credit + EXCLUDED.export_credit,
           built_at = now()
     WHERE d.identity = EXCLUDED.identity AND d.zone = EXCLUDED.zone AND d.day_end = EXCLUDED.day_end;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_written := v_written + v_count;

    DELETE FROM device_em.energy_cost_log WHERE id = ANY(p_log_ids);
    DELETE FROM device_em.energy_cost_day d
     USING device_em.energy_cost_watermark w
     WHERE d.day_start < w.stored_from;

    RETURN QUERY SELECT TRUE, v_written, v_logged;
END;
$$;

-- One snapshot for the dashboard read: summed stored days, what must read live, and the bounds.
CREATE OR REPLACE FUNCTION device_em.fn_energy_cost_day_read(
    p_devices INTEGER[],
    p_from    TIMESTAMPTZ,
    p_to      TIMESTAMPTZ
)
RETURNS TABLE (
    kind             TEXT,
    device           INTEGER,
    channel          SMALLINT,
    zone             VARCHAR,
    identity         BYTEA,
    import_tariff_id INTEGER,
    export_tariff_id INTEGER,
    bucket_rows      BIGINT,
    returned_rows    BIGINT,
    consumption      TEXT,
    returned         TEXT,
    cost             TEXT,
    day_cost         TEXT,
    night_cost       TEXT,
    export_credit    TEXT,
    first_bucket     TIMESTAMPTZ,
    stored_from      TIMESTAMPTZ,
    complete_to      TIMESTAMPTZ
)
LANGUAGE sql
STABLE
AS $$
    WITH w AS MATERIALIZED (
        SELECT x.stored_from, x.complete_to FROM device_em.energy_cost_watermark x
    ), touching AS MATERIALIZED (
        SELECT c.*
          FROM device_em.energy_cost_day c, w
         WHERE c.device = ANY(p_devices)
           AND c.day_start < LEAST(p_to, w.complete_to)
           AND c.day_end > p_from
    ), used AS MATERIALIZED (
        SELECT t.* FROM touching t, w
         WHERE t.day_start >= GREATEST(p_from, w.stored_from)
           AND LEAST(t.day_end, w.complete_to) <= p_to
    ), live_devices AS MATERIALIZED (
        SELECT l.device FROM device_em.energy_cost_log l
         WHERE l.device = ANY(p_devices)
           AND l.day >= (p_from AT TIME ZONE 'UTC')::DATE - 1
           AND l.day <= (p_to AT TIME ZONE 'UTC')::DATE + 1
        UNION
        SELECT r.device FROM device_em.rollup_dirty r, w
         WHERE r.device = ANY(p_devices)
           AND r.tag IN ('total_act_energy', 'total_act_ret_energy')
           AND r.bucket >= p_from AND r.bucket < w.complete_to
        UNION
        SELECT o.device FROM device_em.fn_em_open_from(p_devices) o, w
         WHERE o.open_from < LEAST(p_to, w.complete_to)
        UNION
        SELECT s.source_device FROM device_em.fn_represented_energy_sources(p_devices, p_devices) s
         WHERE s.effective_from < p_to AND s.effective_until > p_from
    ), live_channels AS MATERIALIZED (
        -- A channel-less row has no point to price a stored sum against.
        SELECT u.device, u.channel FROM used u WHERE u.state <> 0 OR u.channel IS NULL
        UNION
        SELECT u.device, u.channel
          FROM used u
          JOIN device_em.energy_cost_price_log p
            ON p.tariff_id IN (u.import_tariff_id, u.export_tariff_id) AND p.from_ts < u.day_end
    )
    SELECT 'bounds', NULL::INTEGER, NULL::SMALLINT, NULL::VARCHAR, NULL::BYTEA, NULL::INTEGER, NULL::INTEGER,
           NULL::BIGINT, NULL::BIGINT, NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::TEXT,
           NULL::TIMESTAMPTZ, w.stored_from, w.complete_to
      FROM w
    UNION ALL
    SELECT 'live_device', l.device, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL,
           NULL, NULL, NULL
      FROM live_devices l
    UNION ALL
    SELECT 'live_channel', l.device, l.channel, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL,
           NULL, NULL, NULL, NULL
      FROM live_channels l
    UNION ALL
    SELECT DISTINCT 'zone', NULL::INTEGER, NULL::SMALLINT, t.zone, NULL::BYTEA, NULL::INTEGER, NULL::INTEGER,
           NULL::BIGINT, NULL::BIGINT, NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::TEXT,
           NULL::TIMESTAMPTZ, NULL::TIMESTAMPTZ, NULL::TIMESTAMPTZ
      FROM touching t
    UNION ALL
    SELECT 'mixed', t.device, t.channel, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL,
           NULL, NULL, NULL
      FROM touching t
     GROUP BY t.device, t.channel
    HAVING count(DISTINCT t.zone) > 1
    UNION ALL
    SELECT 'sum', u.device, u.channel, u.zone, u.identity, u.import_tariff_id, u.export_tariff_id,
           sum(u.bucket_rows)::BIGINT, sum(u.returned_rows)::BIGINT,
           sum(u.consumption)::TEXT, sum(u.returned)::TEXT, sum(u.cost)::TEXT,
           sum(u.day_cost)::TEXT, sum(u.night_cost)::TEXT, sum(u.export_credit)::TEXT,
           min(u.first_bucket), NULL, NULL
      FROM used u
     WHERE u.state = 0
       AND NOT EXISTS (SELECT 1 FROM live_devices l WHERE l.device = u.device)
       AND NOT EXISTS (SELECT 1 FROM live_channels l
                        WHERE l.device = u.device AND l.channel IS NOT DISTINCT FROM u.channel)
     GROUP BY u.device, u.channel, u.zone, u.identity, u.import_tariff_id, u.export_tariff_id;
$$;
--------------DOWN
SET search_path TO device_em, public;

DROP FUNCTION IF EXISTS device_em.fn_energy_cost_day_read(INTEGER[], TIMESTAMPTZ, TIMESTAMPTZ);
DROP FUNCTION IF EXISTS device_em.fn_energy_cost_commit(BIGINT, TIMESTAMPTZ, TIMESTAMPTZ, JSONB, JSONB, JSONB, BIGINT[], BIGINT[]);
DROP FUNCTION IF EXISTS device_em.fn_energy_cost_identities();
DROP FUNCTION IF EXISTS device_em.fn_energy_cost_job_devices();
DROP FUNCTION IF EXISTS device_em.fn_energy_cost_price_log_batch();
DROP FUNCTION IF EXISTS device_em.fn_energy_cost_log_batch(INTEGER);
DROP FUNCTION IF EXISTS device_em.fn_energy_cost_watermark();
DROP FUNCTION IF EXISTS device_em.fn_energy_cost_start(TIMESTAMPTZ);
DROP FUNCTION IF EXISTS device_em.fn_energy_cost_move_threshold(TIMESTAMPTZ, INTEGER);
DROP TRIGGER IF EXISTS trg_energy_cost_price_deleted ON organization.tariff_live_price;
DROP TRIGGER IF EXISTS trg_energy_cost_price_updated ON organization.tariff_live_price;
DROP TRIGGER IF EXISTS trg_energy_cost_price_inserted ON organization.tariff_live_price;
DROP FUNCTION IF EXISTS device_em.fn_energy_cost_price_deleted();
DROP FUNCTION IF EXISTS device_em.fn_energy_cost_price_updated();
DROP FUNCTION IF EXISTS device_em.fn_energy_cost_price_inserted();
DROP TRIGGER IF EXISTS trg_energy_cost_truncated ON device_em.energy_15min;
DROP TRIGGER IF EXISTS trg_energy_cost_deleted ON device_em.energy_15min;
DROP TRIGGER IF EXISTS trg_energy_cost_updated ON device_em.energy_15min;
DROP TRIGGER IF EXISTS trg_energy_cost_inserted ON device_em.energy_15min;
DROP FUNCTION IF EXISTS device_em.fn_energy_cost_reset();
DROP FUNCTION IF EXISTS device_em.fn_energy_cost_log_deleted();
DROP FUNCTION IF EXISTS device_em.fn_energy_cost_log_changed();
DROP FUNCTION IF EXISTS device_em.fn_energy_cost_lock_key();
DROP TABLE IF EXISTS device_em.energy_cost_watermark;
DROP TABLE IF EXISTS device_em.energy_cost_price_log;
DROP TABLE IF EXISTS device_em.energy_cost_log;
DROP TABLE IF EXISTS device_em.energy_cost_day;
