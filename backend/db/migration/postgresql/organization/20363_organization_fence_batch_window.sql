--------------UP
-- The deletion row trigger cost about 0.25 ms per row on the EM and status tables. Writers now
-- check the tenant once per batch and open a transaction-local window for their own statements;
-- the row trigger on device-owned tables skips only while that window is open.
CREATE OR REPLACE FUNCTION organization.fn_deletion_device_fence(p_device int[])
RETURNS void LANGUAGE plpgsql AS $$ DECLARE tenant text; locked text[]:='{}'; pending text[]; BEGIN
    -- The row trigger's check, once per tenant: the device's tenant, else the deletion that captured it.
    -- Owners are read again after locking: a move committed before the owner key was taken shows a new tenant.
    LOOP
        SELECT array_agg(DISTINCT origin.tenant ORDER BY origin.tenant) INTO pending
        FROM (SELECT COALESCE(owner.organization_id,(SELECT operation.organization_id FROM organization.deletion_resource resource
                JOIN organization.deletion_operation operation ON operation.id=resource.operation_id
                WHERE resource.device_id=device.device LIMIT 1)) tenant
            FROM (SELECT DISTINCT device FROM unnest(p_device) device) device
            LEFT JOIN device.list owner ON owner.id=device.device) origin
        WHERE origin.tenant IS NOT NULL AND origin.tenant<>ALL(locked);
        EXIT WHEN pending IS NULL;
        FOREACH tenant IN ARRAY pending LOOP
            -- Try only, like the row trigger: a caller may already hold row locks a purge waits for.
            -- The owner key holds off moves and purges of this tenant's devices until commit.
            IF NOT pg_try_advisory_xact_lock_shared(hashtextextended('organization-deletion:'||tenant,0))
                OR NOT pg_try_advisory_xact_lock_shared(hashtextextended('organization-device-owner:'||tenant,0)) THEN
                RAISE EXCEPTION USING ERRCODE='40001', MESSAGE='organization lifecycle contention';
            END IF;
            IF EXISTS(SELECT 1 FROM organization.deletion_lifecycle WHERE organization_id=tenant) THEN
                RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='organization deletion fenced';
            END IF;
        END LOOP;
        locked:=locked||pending;
    END LOOP;
END; $$;

DO $$ DECLARE scope record; BEGIN
    FOR scope IN SELECT relation_name,tenant_column,ownership_kind FROM organization.deletion_sql_scope
        WHERE ownership_kind='device' ORDER BY relation_name LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS organization_deletion_fence ON %s',scope.relation_name);
        EXECUTE format('CREATE TRIGGER organization_deletion_fence BEFORE INSERT OR UPDATE OR DELETE ON %s FOR EACH ROW WHEN (current_setting(''fm.deletion_fence_window'',true) IS DISTINCT FROM ''on'') EXECUTE FUNCTION organization.fn_deletion_guard(%L,%L,%L)',
            scope.relation_name,scope.tenant_column,scope.ownership_kind,scope.relation_name);
    END LOOP;
END $$;

CREATE OR REPLACE FUNCTION device_em.fn_append_stats_synced_batch_v7_organization_fenced(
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
    p_late_debounce_ms INT,
    p_fence_device     INT[],
    p_fence_id         TEXT[],
    p_fence_epoch      BIGINT[],
    p_fence_lease      UUID[],
    p_enforce          BOOLEAN,
    p_grace_ms         INTEGER
,p_organization_id text[],p_sync_organization_id text[],p_gap_organization_id text[]) RETURNS TABLE (stored BIGINT, fenced_rows INTEGER, fenced_leases UUID[]) LANGUAGE plpgsql AS $$ DECLARE keep_rows boolean[]; keep_sync boolean[]; keep_gap boolean[]; BEGIN
    keep_rows:=organization.fn_deletion_origin_keep(p_device,p_organization_id);
    keep_sync:=organization.fn_deletion_origin_keep(p_sync_device,p_sync_organization_id);
    keep_gap:=organization.fn_deletion_origin_keep(p_gap_device,p_gap_organization_id);
    p_device:=device.fn_keep(p_device,keep_rows);
    p_tag:=device.fn_keep(p_tag,keep_rows);
    p_domain:=device.fn_keep(p_domain,keep_rows);
    p_phase:=device.fn_keep(p_phase,keep_rows);
    p_channel:=device.fn_keep(p_channel,keep_rows);
    p_ts:=device.fn_keep(p_ts,keep_rows);
    p_val:=device.fn_keep(p_val,keep_rows);
    p_sync_device:=device.fn_keep(p_sync_device,keep_sync);
    p_sync_created:=device.fn_keep(p_sync_created,keep_sync);
    p_sync_channel:=device.fn_keep(p_sync_channel,keep_sync);
    p_period:=device.fn_keep(p_period,keep_rows);
    p_gap_device:=device.fn_keep(p_gap_device,keep_gap);
    p_gap_channel:=device.fn_keep(p_gap_channel,keep_gap);
    p_gap_from:=device.fn_keep(p_gap_from,keep_gap);
    p_gap_to:=device.fn_keep(p_gap_to,keep_gap);
    -- Every row below belongs to a kept device, checked once above.
    PERFORM set_config('fm.deletion_fence_window','on',true);
    RETURN QUERY SELECT * FROM device_em.fn_append_stats_synced_batch_v7_fenced(p_device,p_tag,p_domain,p_phase,p_channel,p_ts,p_val,p_source,p_sync_device,p_sync_created,p_sync_channel,p_period,p_gap_device,p_gap_channel,p_gap_from,p_gap_to,p_close_grace_ms,p_late_debounce_ms,p_fence_device,p_fence_id,p_fence_epoch,p_fence_lease,p_enforce,p_grace_ms);
    PERFORM set_config('fm.deletion_fence_window','',true);
END; $$;

CREATE OR REPLACE FUNCTION device.fn_status_push_organization_fenced(
    p_writer VARCHAR(16),
    p_batch_ids VARCHAR(100)[],
    p_row_batch_ids VARCHAR(100)[],
    p_ts DOUBLE PRECISION[],
    p_id INT[],
    p_field VARCHAR(100)[],
    p_field_group VARCHAR(80)[],
    p_value NUMERIC(28, 8)[],
    p_prev_value NUMERIC(28, 8)[],
    p_fence_device INT[],
    p_fence_id TEXT[],
    p_fence_epoch BIGINT[],
    p_fence_lease UUID[],
    p_enforce BOOLEAN,
    p_grace_ms INTEGER
,p_organization_id text[]) RETURNS TABLE (
    batch_ids VARCHAR(100)[],
    fenced_rows INTEGER,
    fenced_leases UUID[],
    origin_kept BOOLEAN[]
) LANGUAGE plpgsql AS $$ DECLARE kept boolean[]; BEGIN
    kept:=organization.fn_deletion_origin_keep(p_id,p_organization_id);
    p_row_batch_ids:=device.fn_keep(p_row_batch_ids,kept);
    p_ts:=device.fn_keep(p_ts,kept);
    p_id:=device.fn_keep(p_id,kept);
    p_field:=device.fn_keep(p_field,kept);
    p_field_group:=device.fn_keep(p_field_group,kept);
    p_value:=device.fn_keep(p_value,kept);
    p_prev_value:=device.fn_keep(p_prev_value,kept);
    -- Every row below belongs to a kept device, checked once above.
    PERFORM set_config('fm.deletion_fence_window','on',true);
    RETURN QUERY SELECT result.*,kept FROM device.fn_status_push_batches_fenced(p_writer,p_batch_ids,p_row_batch_ids,p_ts,p_id,p_field,p_field_group,p_value,p_prev_value,p_fence_device,p_fence_id,p_fence_epoch,p_fence_lease,p_enforce,p_grace_ms) result;
    PERFORM set_config('fm.deletion_fence_window','',true);
END; $$;

CREATE OR REPLACE FUNCTION device_em.fn_append_stats_dirty_count_organization_fenced(
    p_device INT[],
    p_tag VARCHAR(30)[],
    p_domain VARCHAR(16)[],
    p_phase VARCHAR(1)[],
    p_channel SMALLINT[],
    p_ts BIGINT[],
    p_val REAL[],
    p_source VARCHAR(16)
,p_organization_id text[]) RETURNS BIGINT LANGUAGE plpgsql AS $$ DECLARE kept boolean[]; stored bigint; BEGIN
    kept:=organization.fn_deletion_origin_keep(p_device,p_organization_id);
    p_device:=device.fn_keep(p_device,kept);
    p_tag:=device.fn_keep(p_tag,kept);
    p_domain:=device.fn_keep(p_domain,kept);
    p_phase:=device.fn_keep(p_phase,kept);
    p_channel:=device.fn_keep(p_channel,kept);
    p_ts:=device.fn_keep(p_ts,kept);
    p_val:=device.fn_keep(p_val,kept);
    -- Every row below belongs to a kept device, checked once above.
    PERFORM set_config('fm.deletion_fence_window','on',true);
    stored:=device_em.fn_append_stats_dirty_count(p_device,p_tag,p_domain,p_phase,p_channel,p_ts,p_val,p_source);
    PERFORM set_config('fm.deletion_fence_window','',true);
    RETURN stored;
END; $$;

CREATE OR REPLACE FUNCTION device.fn_status_push(
    p_ts DOUBLE PRECISION[],
    p_id INT[],
    p_field VARCHAR(100)[],
    p_field_group VARCHAR(80)[],
    p_value NUMERIC(28, 8)[],
    p_prev_value NUMERIC(28, 8)[]
)
RETURNS void
AS
$$
BEGIN
    PERFORM organization.fn_deletion_device_fence(p_id);
    PERFORM set_config('fm.deletion_fence_window','on',true);
    INSERT INTO device.status (id, ts, field, field_group, "value", prev_value)
        SELECT
            id, to_timestamp(_ts) ts, field, field_group, value, prev_value
        FROM
            unnest(p_id, p_ts, p_field, p_field_group, p_value, p_prev_value) as u(id, _ts, field, field_group, value, prev_value);
    PERFORM set_config('fm.deletion_fence_window','',true);
END;
$$
LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION device_em.fn_energy_total_rebuild(
    p_devices     INTEGER[],
    p_days        DATE[],
    p_log_ids     BIGINT[],
    p_version     BIGINT,
    p_complete_to TIMESTAMPTZ
)
RETURNS TABLE (committed BOOLEAN, rows_written INTEGER)
LANGUAGE plpgsql
SET timescaledb.max_tuples_decompressed_per_dml_transaction TO '0'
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

    -- Log rows of other devices are never deleted here, so the batch fence covers every row written below.
    PERFORM organization.fn_deletion_device_fence(p_devices);
    PERFORM set_config('fm.deletion_fence_window','on',true);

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

    DELETE FROM device_em.energy_total_log WHERE id = ANY(p_log_ids) AND device = ANY(p_devices);
    PERFORM set_config('fm.deletion_fence_window','',true);

    RETURN QUERY SELECT TRUE, v_written;
END;
$$;

CREATE OR REPLACE FUNCTION device_em.fn_em_close_sweep_v7(
    p_close_grace_ms INT,
    p_limit          INT DEFAULT 500,
    p_max_buckets    INT DEFAULT 4
)
RETURNS TABLE (channels INT, blocks BIGINT)
LANGUAGE plpgsql
SET fm.energy_writer TO 'app'
SET work_mem TO '64MB'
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
    -- Every row written below belongs to a claimed channel's device.
    PERFORM organization.fn_deletion_device_fence(v_dev);
    PERFORM set_config('fm.deletion_fence_window','on',true);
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
    PERFORM set_config('fm.deletion_fence_window','',true);
    RETURN QUERY SELECT cardinality(v_dev), v_n;
END;
$$;

--------------DOWN
CREATE OR REPLACE FUNCTION device_em.fn_em_close_sweep_v7(
    p_close_grace_ms INT,
    p_limit          INT DEFAULT 500,
    p_max_buckets    INT DEFAULT 4
)
RETURNS TABLE (channels INT, blocks BIGINT)
LANGUAGE plpgsql
SET fm.energy_writer TO 'app'
SET work_mem TO '64MB'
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

CREATE OR REPLACE FUNCTION device_em.fn_energy_total_rebuild(
    p_devices     INTEGER[],
    p_days        DATE[],
    p_log_ids     BIGINT[],
    p_version     BIGINT,
    p_complete_to TIMESTAMPTZ
)
RETURNS TABLE (committed BOOLEAN, rows_written INTEGER)
LANGUAGE plpgsql
SET timescaledb.max_tuples_decompressed_per_dml_transaction TO '0'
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

CREATE OR REPLACE FUNCTION device.fn_status_push(
    p_ts DOUBLE PRECISION[],
    p_id INT[],
    p_field VARCHAR(100)[],
    p_field_group VARCHAR(80)[],
    p_value NUMERIC(28, 8)[],
    p_prev_value NUMERIC(28, 8)[]
)
RETURNS void
AS
$$
BEGIN
    INSERT INTO device.status (id, ts, field, field_group, "value", prev_value)
        SELECT
            id, to_timestamp(_ts) ts, field, field_group, value, prev_value
        FROM
            unnest(p_id, p_ts, p_field, p_field_group, p_value, p_prev_value) as u(id, _ts, field, field_group, value, prev_value);
END;
$$
LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION device_em.fn_append_stats_dirty_count_organization_fenced(
    p_device INT[],
    p_tag VARCHAR(30)[],
    p_domain VARCHAR(16)[],
    p_phase VARCHAR(1)[],
    p_channel SMALLINT[],
    p_ts BIGINT[],
    p_val REAL[],
    p_source VARCHAR(16)
,p_organization_id text[]) RETURNS BIGINT LANGUAGE plpgsql AS $$ DECLARE kept boolean[]; BEGIN
    kept:=organization.fn_deletion_origin_keep(p_device,p_organization_id);
    p_device:=device.fn_keep(p_device,kept);
    p_tag:=device.fn_keep(p_tag,kept);
    p_domain:=device.fn_keep(p_domain,kept);
    p_phase:=device.fn_keep(p_phase,kept);
    p_channel:=device.fn_keep(p_channel,kept);
    p_ts:=device.fn_keep(p_ts,kept);
    p_val:=device.fn_keep(p_val,kept);
    RETURN device_em.fn_append_stats_dirty_count(p_device,p_tag,p_domain,p_phase,p_channel,p_ts,p_val,p_source);
END; $$;

CREATE OR REPLACE FUNCTION device.fn_status_push_organization_fenced(
    p_writer VARCHAR(16),
    p_batch_ids VARCHAR(100)[],
    p_row_batch_ids VARCHAR(100)[],
    p_ts DOUBLE PRECISION[],
    p_id INT[],
    p_field VARCHAR(100)[],
    p_field_group VARCHAR(80)[],
    p_value NUMERIC(28, 8)[],
    p_prev_value NUMERIC(28, 8)[],
    p_fence_device INT[],
    p_fence_id TEXT[],
    p_fence_epoch BIGINT[],
    p_fence_lease UUID[],
    p_enforce BOOLEAN,
    p_grace_ms INTEGER
,p_organization_id text[]) RETURNS TABLE (
    batch_ids VARCHAR(100)[],
    fenced_rows INTEGER,
    fenced_leases UUID[],
    origin_kept BOOLEAN[]
) LANGUAGE plpgsql AS $$ DECLARE kept boolean[]; BEGIN
    kept:=organization.fn_deletion_origin_keep(p_id,p_organization_id);
    p_row_batch_ids:=device.fn_keep(p_row_batch_ids,kept);
    p_ts:=device.fn_keep(p_ts,kept);
    p_id:=device.fn_keep(p_id,kept);
    p_field:=device.fn_keep(p_field,kept);
    p_field_group:=device.fn_keep(p_field_group,kept);
    p_value:=device.fn_keep(p_value,kept);
    p_prev_value:=device.fn_keep(p_prev_value,kept);
    RETURN QUERY SELECT result.*,kept FROM device.fn_status_push_batches_fenced(p_writer,p_batch_ids,p_row_batch_ids,p_ts,p_id,p_field,p_field_group,p_value,p_prev_value,p_fence_device,p_fence_id,p_fence_epoch,p_fence_lease,p_enforce,p_grace_ms) result;
END; $$;

CREATE OR REPLACE FUNCTION device_em.fn_append_stats_synced_batch_v7_organization_fenced(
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
    p_late_debounce_ms INT,
    p_fence_device     INT[],
    p_fence_id         TEXT[],
    p_fence_epoch      BIGINT[],
    p_fence_lease      UUID[],
    p_enforce          BOOLEAN,
    p_grace_ms         INTEGER
,p_organization_id text[],p_sync_organization_id text[],p_gap_organization_id text[]) RETURNS TABLE (stored BIGINT, fenced_rows INTEGER, fenced_leases UUID[]) LANGUAGE plpgsql AS $$ DECLARE keep_rows boolean[]; keep_sync boolean[]; keep_gap boolean[]; BEGIN
    keep_rows:=organization.fn_deletion_origin_keep(p_device,p_organization_id);
    keep_sync:=organization.fn_deletion_origin_keep(p_sync_device,p_sync_organization_id);
    keep_gap:=organization.fn_deletion_origin_keep(p_gap_device,p_gap_organization_id);
    p_device:=device.fn_keep(p_device,keep_rows);
    p_tag:=device.fn_keep(p_tag,keep_rows);
    p_domain:=device.fn_keep(p_domain,keep_rows);
    p_phase:=device.fn_keep(p_phase,keep_rows);
    p_channel:=device.fn_keep(p_channel,keep_rows);
    p_ts:=device.fn_keep(p_ts,keep_rows);
    p_val:=device.fn_keep(p_val,keep_rows);
    p_sync_device:=device.fn_keep(p_sync_device,keep_sync);
    p_sync_created:=device.fn_keep(p_sync_created,keep_sync);
    p_sync_channel:=device.fn_keep(p_sync_channel,keep_sync);
    p_period:=device.fn_keep(p_period,keep_rows);
    p_gap_device:=device.fn_keep(p_gap_device,keep_gap);
    p_gap_channel:=device.fn_keep(p_gap_channel,keep_gap);
    p_gap_from:=device.fn_keep(p_gap_from,keep_gap);
    p_gap_to:=device.fn_keep(p_gap_to,keep_gap);
    RETURN QUERY SELECT * FROM device_em.fn_append_stats_synced_batch_v7_fenced(p_device,p_tag,p_domain,p_phase,p_channel,p_ts,p_val,p_source,p_sync_device,p_sync_created,p_sync_channel,p_period,p_gap_device,p_gap_channel,p_gap_from,p_gap_to,p_close_grace_ms,p_late_debounce_ms,p_fence_device,p_fence_id,p_fence_epoch,p_fence_lease,p_enforce,p_grace_ms);
END; $$;

DO $$ DECLARE scope record; BEGIN
    FOR scope IN SELECT relation_name,tenant_column,ownership_kind FROM organization.deletion_sql_scope
        WHERE ownership_kind='device' ORDER BY relation_name LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS organization_deletion_fence ON %s',scope.relation_name);
        EXECUTE format('CREATE TRIGGER organization_deletion_fence BEFORE INSERT OR UPDATE OR DELETE ON %s FOR EACH ROW EXECUTE FUNCTION organization.fn_deletion_guard(%L,%L,%L)',
            scope.relation_name,scope.tenant_column,scope.ownership_kind,scope.relation_name);
    END LOOP;
END $$;

DROP FUNCTION IF EXISTS organization.fn_deletion_device_fence(int[]);
