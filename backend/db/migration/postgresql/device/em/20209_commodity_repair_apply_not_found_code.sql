--------------UP
-- A preview that is gone, or whose device was deleted, gets a stable domain
-- code instead of a generic database error. Body otherwise as in 20049.
CREATE OR REPLACE FUNCTION device_em.fn_apply_commodity_repair(
    p_organization_id VARCHAR,
    p_preview_id BIGINT,
    p_device INTEGER,
    p_applied_by VARCHAR
)
RETURNS TABLE (
    preview_id BIGINT,
    applied_rows BIGINT,
    raw_rows_reclassified BIGINT,
    coverage_start TIMESTAMPTZ,
    applied_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SET timescaledb.max_tuples_decompressed_per_dml_transaction TO '0'
SET lock_timeout TO '30s'
AS $$
DECLARE
    v_repair device_em.commodity_repair%ROWTYPE;
    v_snapshot RECORD;
    v_applied_rows BIGINT;
    v_raw_rows BIGINT;
    v_coverage_start TIMESTAMPTZ;
    v_applied_at TIMESTAMPTZ;
BEGIN
    SELECT * INTO v_repair
      FROM device_em.commodity_repair r
     WHERE r.id = p_preview_id
       AND r.organization_id = p_organization_id
       AND r.device = p_device
     FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'commodity repair preview not found'
            USING ERRCODE = 'P0002', DETAIL = 'ResourceNotFound';
    END IF;
    IF v_repair.status = 'applied' THEN
        RETURN QUERY SELECT
            v_repair.id, v_repair.applied_rows,
            v_repair.raw_rows_reclassified, v_repair.coverage_start,
            v_repair.applied_at;
        RETURN;
    END IF;
    IF v_repair.preview_row_count = 0
       OR v_repair.preview_rollup_conflict_count <> 0
       OR v_repair.preview_raw_conflict_count <> 0
       OR v_repair.preview_dirty_count <> 0 THEN
        RAISE EXCEPTION 'commodity repair preview is not eligible';
    END IF;

    -- Rare operator maintenance window. This fixed-order lock has no normal
    -- ingest overhead, permits concurrent reads, and pauses writers only for
    -- the bounded recheck + two updates below. The recheck under the lock
    -- closes the preview/apply phantom window.
    LOCK TABLE device_em.stats, device_em.energy_15min
        IN SHARE ROW EXCLUSIVE MODE;

    SELECT * INTO v_snapshot
      FROM device_em.fn_commodity_repair_snapshot(
          v_repair.device, v_repair.channel, v_repair.tag,
          v_repair.from_ts, v_repair.to_ts,
          v_repair.expected_commodity,
          v_repair.expected_electrical_source,
          v_repair.target_commodity,
          v_repair.target_electrical_source,
          v_repair.target_domain
      );
    IF v_snapshot.row_count <> v_repair.preview_row_count
       OR v_snapshot.raw_row_count <> v_repair.preview_raw_row_count
       OR v_snapshot.quantity IS DISTINCT FROM v_repair.preview_quantity
       OR v_snapshot.rollup_conflict_count <> 0
       OR v_snapshot.raw_conflict_count <> 0
       OR v_snapshot.dirty_count <> 0
       OR v_snapshot.fingerprint <> v_repair.preview_fingerprint THEN
        RAISE EXCEPTION
            'commodity repair source rows changed after preview; preview again';
    END IF;

    UPDATE device_em.stats s
       SET domain = v_repair.target_domain,
           commodity = v_repair.target_commodity,
           electrical_source = v_repair.target_electrical_source
     WHERE s.device = v_repair.device
       AND s.channel = v_repair.channel
       AND s.tag = v_repair.tag
       AND s.ts >= v_repair.from_ts
       AND s.ts < v_repair.to_ts
       AND s.commodity = v_repair.expected_commodity
       AND s.electrical_source IS NOT DISTINCT FROM
           v_repair.expected_electrical_source;
    GET DIAGNOSTICS v_raw_rows = ROW_COUNT;
    IF v_raw_rows <> v_repair.preview_raw_row_count THEN
        RAISE EXCEPTION 'commodity repair raw row count changed';
    END IF;

    UPDATE device_em.energy_15min e
       SET domain = v_repair.target_domain,
           commodity = v_repair.target_commodity,
           electrical_source = v_repair.target_electrical_source
     WHERE e.device = v_repair.device
       AND e.channel = v_repair.channel
       AND e.tag = v_repair.tag
       AND e.bucket >= v_repair.from_ts
       AND e.bucket < v_repair.to_ts
       AND e.commodity = v_repair.expected_commodity
       AND e.electrical_source IS NOT DISTINCT FROM
           v_repair.expected_electrical_source;
    GET DIAGNOSTICS v_applied_rows = ROW_COUNT;
    IF v_applied_rows <> v_repair.preview_row_count THEN
        RAISE EXCEPTION 'commodity repair applied row count changed';
    END IF;

    SELECT min(e.bucket) INTO v_coverage_start
      FROM device_em.energy_15min e
     WHERE e.device = v_repair.device
       AND e.channel = v_repair.channel
       AND e.tag = v_repair.tag
       AND e.commodity = v_repair.target_commodity
       AND e.electrical_source IS NOT DISTINCT FROM
           v_repair.target_electrical_source;
    IF v_coverage_start IS NULL THEN
        RAISE EXCEPTION 'commodity repair produced no target coverage';
    END IF;

    v_applied_at := clock_timestamp();
    UPDATE device_em.commodity_repair
       SET status = 'applied',
           applied_rows = v_applied_rows,
           raw_rows_reclassified = v_raw_rows,
           coverage_start = v_coverage_start,
           applied_by = p_applied_by,
           applied_at = v_applied_at
     WHERE id = v_repair.id;

    RETURN QUERY SELECT
        v_repair.id, v_applied_rows, v_raw_rows,
        v_coverage_start, v_applied_at;
END;
$$;

--------------DOWN
CREATE OR REPLACE FUNCTION device_em.fn_apply_commodity_repair(
    p_organization_id VARCHAR,
    p_preview_id BIGINT,
    p_device INTEGER,
    p_applied_by VARCHAR
)
RETURNS TABLE (
    preview_id BIGINT,
    applied_rows BIGINT,
    raw_rows_reclassified BIGINT,
    coverage_start TIMESTAMPTZ,
    applied_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SET timescaledb.max_tuples_decompressed_per_dml_transaction TO '0'
SET lock_timeout TO '30s'
AS $$
DECLARE
    v_repair device_em.commodity_repair%ROWTYPE;
    v_snapshot RECORD;
    v_applied_rows BIGINT;
    v_raw_rows BIGINT;
    v_coverage_start TIMESTAMPTZ;
    v_applied_at TIMESTAMPTZ;
BEGIN
    SELECT * INTO v_repair
      FROM device_em.commodity_repair r
     WHERE r.id = p_preview_id
       AND r.organization_id = p_organization_id
       AND r.device = p_device
     FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'commodity repair preview not found';
    END IF;
    IF v_repair.status = 'applied' THEN
        RETURN QUERY SELECT
            v_repair.id, v_repair.applied_rows,
            v_repair.raw_rows_reclassified, v_repair.coverage_start,
            v_repair.applied_at;
        RETURN;
    END IF;
    IF v_repair.preview_row_count = 0
       OR v_repair.preview_rollup_conflict_count <> 0
       OR v_repair.preview_raw_conflict_count <> 0
       OR v_repair.preview_dirty_count <> 0 THEN
        RAISE EXCEPTION 'commodity repair preview is not eligible';
    END IF;

    -- Rare operator maintenance window. This fixed-order lock has no normal
    -- ingest overhead, permits concurrent reads, and pauses writers only for
    -- the bounded recheck + two updates below. The recheck under the lock
    -- closes the preview/apply phantom window.
    LOCK TABLE device_em.stats, device_em.energy_15min
        IN SHARE ROW EXCLUSIVE MODE;

    SELECT * INTO v_snapshot
      FROM device_em.fn_commodity_repair_snapshot(
          v_repair.device, v_repair.channel, v_repair.tag,
          v_repair.from_ts, v_repair.to_ts,
          v_repair.expected_commodity,
          v_repair.expected_electrical_source,
          v_repair.target_commodity,
          v_repair.target_electrical_source,
          v_repair.target_domain
      );
    IF v_snapshot.row_count <> v_repair.preview_row_count
       OR v_snapshot.raw_row_count <> v_repair.preview_raw_row_count
       OR v_snapshot.quantity IS DISTINCT FROM v_repair.preview_quantity
       OR v_snapshot.rollup_conflict_count <> 0
       OR v_snapshot.raw_conflict_count <> 0
       OR v_snapshot.dirty_count <> 0
       OR v_snapshot.fingerprint <> v_repair.preview_fingerprint THEN
        RAISE EXCEPTION
            'commodity repair source rows changed after preview; preview again';
    END IF;

    UPDATE device_em.stats s
       SET domain = v_repair.target_domain,
           commodity = v_repair.target_commodity,
           electrical_source = v_repair.target_electrical_source
     WHERE s.device = v_repair.device
       AND s.channel = v_repair.channel
       AND s.tag = v_repair.tag
       AND s.ts >= v_repair.from_ts
       AND s.ts < v_repair.to_ts
       AND s.commodity = v_repair.expected_commodity
       AND s.electrical_source IS NOT DISTINCT FROM
           v_repair.expected_electrical_source;
    GET DIAGNOSTICS v_raw_rows = ROW_COUNT;
    IF v_raw_rows <> v_repair.preview_raw_row_count THEN
        RAISE EXCEPTION 'commodity repair raw row count changed';
    END IF;

    UPDATE device_em.energy_15min e
       SET domain = v_repair.target_domain,
           commodity = v_repair.target_commodity,
           electrical_source = v_repair.target_electrical_source
     WHERE e.device = v_repair.device
       AND e.channel = v_repair.channel
       AND e.tag = v_repair.tag
       AND e.bucket >= v_repair.from_ts
       AND e.bucket < v_repair.to_ts
       AND e.commodity = v_repair.expected_commodity
       AND e.electrical_source IS NOT DISTINCT FROM
           v_repair.expected_electrical_source;
    GET DIAGNOSTICS v_applied_rows = ROW_COUNT;
    IF v_applied_rows <> v_repair.preview_row_count THEN
        RAISE EXCEPTION 'commodity repair applied row count changed';
    END IF;

    SELECT min(e.bucket) INTO v_coverage_start
      FROM device_em.energy_15min e
     WHERE e.device = v_repair.device
       AND e.channel = v_repair.channel
       AND e.tag = v_repair.tag
       AND e.commodity = v_repair.target_commodity
       AND e.electrical_source IS NOT DISTINCT FROM
           v_repair.target_electrical_source;
    IF v_coverage_start IS NULL THEN
        RAISE EXCEPTION 'commodity repair produced no target coverage';
    END IF;

    v_applied_at := clock_timestamp();
    UPDATE device_em.commodity_repair
       SET status = 'applied',
           applied_rows = v_applied_rows,
           raw_rows_reclassified = v_raw_rows,
           coverage_start = v_coverage_start,
           applied_by = p_applied_by,
           applied_at = v_applied_at
     WHERE id = v_repair.id;

    RETURN QUERY SELECT
        v_repair.id, v_applied_rows, v_raw_rows,
        v_coverage_start, v_applied_at;
END;
$$;
