--------------UP
-- Stored billing-day cost fixes (decision energy-cost-day-store): fair rebuild batches, no duplicate log days, one commit guard, organization changes.
SET search_path TO device_em, public;

-- Each organization's newest days in turn, so one tenant's backlog cannot starve the others.
CREATE OR REPLACE FUNCTION device_em.fn_energy_cost_log_batch(p_limit INTEGER)
RETURNS TABLE (ids BIGINT[], device INTEGER, day TEXT)
LANGUAGE sql
STABLE
AS $$
    SELECT g.ids, g.device, to_char(g.day, 'YYYY-MM-DD')
      FROM (SELECT array_agg(l.id) AS ids, l.device, l.day,
                   row_number() OVER (PARTITION BY d.organization_id ORDER BY l.day DESC, l.device) AS turn
              FROM device_em.energy_cost_log l
              LEFT JOIN device.list d ON d.id = l.device
             GROUP BY l.device, l.day, d.organization_id) g
     ORDER BY g.turn, g.day DESC, g.device
     LIMIT p_limit;
$$;

-- One commit per run: the version check makes a second job's commit fail, so no bucket is added twice.
-- A day already waiting in the log, and not deleted by this commit, is not logged again.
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
     WHERE p.id = ANY(p_price_log_ids)
       AND NOT EXISTS (SELECT 1 FROM device_em.energy_cost_log l
                        WHERE l.device = d.device AND l.day = g.day::DATE AND l.id <> ALL(p_log_ids));
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_logged := v_logged + v_count;
    DELETE FROM device_em.energy_cost_price_log WHERE id = ANY(p_price_log_ids);

    -- A stored identity that no longer prices its channel: its days are rebuilt by later runs.
    INSERT INTO device_em.energy_cost_log (device, day)
    SELECT DISTINCT d.device, g.day::DATE
      FROM jsonb_to_recordset(p_stale) s(device INTEGER, channel SMALLINT, identity TEXT)
      JOIN device_em.energy_cost_day d
        ON d.device = s.device AND d.channel IS NOT DISTINCT FROM s.channel
       AND d.identity = decode(s.identity, 'hex')
     CROSS JOIN LATERAL generate_series((d.day_start AT TIME ZONE 'UTC')::DATE,
                                        ((d.day_end - INTERVAL '1 microsecond') AT TIME ZONE 'UTC')::DATE,
                                        INTERVAL '1 day') g(day)
     WHERE NOT EXISTS (SELECT 1 FROM device_em.energy_cost_log l
                        WHERE l.device = d.device AND l.day = g.day::DATE AND l.id <> ALL(p_log_ids));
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
     WHERE s.mode = 'add' AND (d.identity <> decode(s.identity, 'hex') OR d.zone <> s.zone OR d.day_end <> s.day_end)
       AND NOT EXISTS (SELECT 1 FROM device_em.energy_cost_log l
                        WHERE l.device = s.device AND l.day = g.day::DATE AND l.id <> ALL(p_log_ids));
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

-- Organization-less devices ingest energy but the job skips them: a device that changes organization rebuilds its stored days.
CREATE OR REPLACE FUNCTION device_em.fn_energy_cost_log_organization_changed()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    v_first TIMESTAMPTZ;
BEGIN
    SELECT min(e.bucket) INTO v_first
      FROM device_em.energy_15min e, device_em.energy_cost_watermark w
     WHERE e.device = NEW.id
       AND e.tag IN ('total_act_energy', 'total_act_ret_energy')
       AND e.bucket >= w.stored_from;
    IF v_first IS NULL THEN
        RETURN NULL;
    END IF;
    -- Through tomorrow (UTC): past any day a running job can store before it sees the new organization.
    INSERT INTO device_em.energy_cost_log (device, day)
    SELECT NEW.id, g.day::DATE
      FROM generate_series((v_first AT TIME ZONE 'UTC')::DATE,
                           (now() AT TIME ZONE 'UTC')::DATE + 1,
                           INTERVAL '1 day') g(day);
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_energy_cost_organization_changed ON device.list;
CREATE TRIGGER trg_energy_cost_organization_changed
AFTER UPDATE OF organization_id ON device.list
FOR EACH ROW
WHEN (OLD.organization_id IS DISTINCT FROM NEW.organization_id)
EXECUTE FUNCTION device_em.fn_energy_cost_log_organization_changed();
--------------DOWN
SET search_path TO device_em, public;

DROP TRIGGER IF EXISTS trg_energy_cost_organization_changed ON device.list;
DROP FUNCTION IF EXISTS device_em.fn_energy_cost_log_organization_changed();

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
