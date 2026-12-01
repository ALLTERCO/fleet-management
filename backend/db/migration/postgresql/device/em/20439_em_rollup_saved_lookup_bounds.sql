--------------UP
-- Saved-row chunk pruning uses the containing UTC day while the exact bucket and full key stay unchanged.
CREATE OR REPLACE FUNCTION device_em.fn_project_rollup_keys(p_ids BIGINT[], p_missing_only BOOLEAN DEFAULT FALSE)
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
    v_devices INT[];
BEGIN
    LOCK TABLE ONLY device_em.stats IN ROW EXCLUSIVE MODE;
    -- A claim skips rows another writer holds, so it never waits in a lock cycle.
    SELECT array_agg(locked.id ORDER BY locked.id) INTO v_ids FROM (
        SELECT d.id FROM device_em.rollup_dirty d
        WHERE d.id = ANY(p_ids) ORDER BY d.id FOR UPDATE SKIP LOCKED
    ) locked;
    IF v_ids IS NULL THEN RETURN QUERY SELECT 0, 0, 0, 0; RETURN; END IF;
    SELECT min(bucket), max(bucket), array_agg(DISTINCT device) INTO v_from, v_to, v_devices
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

    -- Every row written below belongs to a claimed key's device.
    PERFORM organization.fn_deletion_device_fence(v_devices);
    PERFORM set_config('fm.deletion_fence_window','on',true);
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
        -- Narrow pruning bounds can favor a bucket-only scan instead of the available full key.
        LEFT JOIN LATERAL (
            SELECT e.bucket, e.source_kind, e.source_expiry_id
            FROM device_em.energy_15min e
            WHERE e.bucket=c.bucket
              AND e.bucket >= (date_trunc('day', $2 AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')
              AND e.bucket < ((date_trunc('day', $2 AT TIME ZONE 'UTC') + INTERVAL '1 day') AT TIME ZONE 'UTC')
              AND e.device=c.device AND e.tag=c.tag AND e.domain=c.domain
              AND e.phase IS NOT DISTINCT FROM c.phase AND e.channel IS NOT DISTINCT FROM c.channel
            LIMIT 1
        ) e ON TRUE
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
    PERFORM set_config('fm.deletion_fence_window','',true);
END;
$$;

--------------DOWN
-- The projection ran the deletion row trigger per row and, with statistics older than the bucket, scanned the
-- whole bucket once per key. It now fences its devices once and probes stored blocks by key.
CREATE OR REPLACE FUNCTION device_em.fn_project_rollup_keys(p_ids BIGINT[], p_missing_only BOOLEAN DEFAULT FALSE)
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
    v_devices INT[];
BEGIN
    LOCK TABLE ONLY device_em.stats IN ROW EXCLUSIVE MODE;
    -- A claim skips rows another writer holds, so it never waits in a lock cycle.
    SELECT array_agg(locked.id ORDER BY locked.id) INTO v_ids FROM (
        SELECT d.id FROM device_em.rollup_dirty d
        WHERE d.id = ANY(p_ids) ORDER BY d.id FOR UPDATE SKIP LOCKED
    ) locked;
    IF v_ids IS NULL THEN RETURN QUERY SELECT 0, 0, 0, 0; RETURN; END IF;
    SELECT min(bucket), max(bucket), array_agg(DISTINCT device) INTO v_from, v_to, v_devices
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

    -- Every row written below belongs to a claimed key's device.
    PERFORM organization.fn_deletion_device_fence(v_devices);
    PERFORM set_config('fm.deletion_fence_window','on',true);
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
        -- One key probe per claim, so a stale bucket estimate cannot pick a bucket-wide scan; the range drops chunks at plan time.
        LEFT JOIN LATERAL (
            SELECT e.bucket, e.source_kind, e.source_expiry_id
            FROM device_em.energy_15min e
            WHERE e.bucket=c.bucket AND e.bucket >= $2 AND e.bucket < $3
              AND e.device=c.device AND e.tag=c.tag AND e.domain=c.domain
              AND e.phase IS NOT DISTINCT FROM c.phase AND e.channel IS NOT DISTINCT FROM c.channel
            LIMIT 1
        ) e ON TRUE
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
    PERFORM set_config('fm.deletion_fence_window','',true);
END;
$$;

