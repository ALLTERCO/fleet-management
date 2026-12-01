--------------UP
-- Device.Delete held the tenant owner key for the whole purge, so every writer
-- and rollup of the tenant waited on each delete. A delete now only marks the
-- row: hidden, denied, out of its groups, tags and locations, and fenced from
-- writers at once, with no owner key. A background worker deletes the
-- device's data table by table in short batches, each holding the owner key
-- for one short transaction, and the device row last. Audit rows stay for
-- their own retention; the foreign key clears their device link at the end.
ALTER TABLE device.list ADD COLUMN IF NOT EXISTS purge_due_at TIMESTAMPTZ;
ALTER TABLE device.list ADD COLUMN IF NOT EXISTS purge_marked_at TIMESTAMPTZ;
ALTER TABLE device.list ADD COLUMN IF NOT EXISTS purge_attempts INTEGER;
ALTER TABLE device.list ADD COLUMN IF NOT EXISTS purge_error TEXT;

COMMENT ON COLUMN device.list.purge_due_at IS
    'Set by Device.Delete. The purge worker deletes the device once due. Never cleared: a delete is irreversible.';

-- Stays empty except while purges wait, so the worker never scans device.list.
CREATE INDEX IF NOT EXISTS idx_device_list_purge_due
    ON device.list (purge_due_at, id)
    WHERE purge_due_at IS NOT NULL;

-- A deleted device leaves groups, tags and locations at once; these are the
-- rows its foreign keys would cascade away at the purge.
CREATE OR REPLACE FUNCTION device.fn_mark_for_purge(p_id INT)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
    v_org VARCHAR;
BEGIN
    UPDATE device.list
       SET purge_due_at = COALESCE(purge_due_at, now()),
           purge_marked_at = COALESCE(purge_marked_at, now()),
           deleted_at = COALESCE(deleted_at, now()),
           control_access = 2
     WHERE id = p_id
    RETURNING organization_id INTO v_org;
    IF v_org IS NULL THEN
        RETURN;
    END IF;
    DELETE FROM organization.group_members WHERE organization_id = v_org AND device_id = p_id;
    DELETE FROM organization.tag_assignments WHERE organization_id = v_org AND device_id = p_id;
    DELETE FROM organization.location_assignments WHERE organization_id = v_org AND device_id = p_id;
END;
$$;

-- Re-admission waits for the purge: no path may allow a marked device again.
CREATE OR REPLACE FUNCTION device.fn_keep_purge_denied()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.control_access := OLD.control_access;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS device_list_keep_purge_denied ON device.list;
CREATE TRIGGER device_list_keep_purge_denied
BEFORE UPDATE OF control_access ON device.list
FOR EACH ROW
WHEN (OLD.purge_due_at IS NOT NULL
      AND NEW.control_access IS DISTINCT FROM OLD.control_access)
EXECUTE FUNCTION device.fn_keep_purge_denied();

-- A deleted device is not in the trash: only Retire can be undone.
CREATE OR REPLACE FUNCTION device.fn_list_retired(p_organization_id VARCHAR)
RETURNS TABLE (
    id INT,
    external_id VARCHAR,
    organization_id VARCHAR,
    kind VARCHAR,
    deleted_at TIMESTAMPTZ
)
AS
$$
    SELECT id, external_id, organization_id, kind, deleted_at
      FROM device.list
     WHERE organization_id = p_organization_id
       AND deleted_at IS NOT NULL
       AND purge_due_at IS NULL
     ORDER BY deleted_at DESC;
$$
LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION device.fn_restore(p_id INT)
RETURNS void
AS
$$
BEGIN
    IF EXISTS (SELECT 1 FROM device.list WHERE id = p_id AND purge_due_at IS NOT NULL) THEN
        RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'device deleted';
    END IF;
    UPDATE device.list SET deleted_at = NULL
     WHERE id = p_id AND deleted_at IS NOT NULL AND purge_due_at IS NULL;
END;
$$
LANGUAGE plpgsql;

-- A deleted device must not be offered for re-approval while it waits.
CREATE OR REPLACE FUNCTION device.fn_fetch_denied(
    p_organization_id VARCHAR
) RETURNS TABLE (
        external_id VARCHAR(50),
        id INT,
        control_access SMALLINT,
        created TIMESTAMPTZ,
        updated TIMESTAMPTZ,
        jdoc JSONB
    )
LANGUAGE sql
STABLE
AS $$
    SELECT d.external_id, d.id, d.control_access, d.created, d.updated, d.jdoc
      FROM device.list d
     WHERE d.kind = 'physical'
       AND d.control_access = 2
       AND d.organization_id = p_organization_id
       AND d.purge_due_at IS NULL;
$$;

-- Writers drop rows of a marked device, as they do for a purged one.
CREATE OR REPLACE FUNCTION organization.fn_deletion_origin_keep(p_device int[],p_organization_id text[])
RETURNS boolean[] LANGUAGE plpgsql AS $$ DECLARE tenant text; allowed text[]:='{}'; checked jsonb; kept boolean[]; BEGIN
    IF cardinality(p_device) IS DISTINCT FROM cardinality(p_organization_id) THEN
        RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='origin arrays must have equal lengths';
    END IF;
    -- Once per tenant, not per row: the deletion key holds off admission, the owner key holds off moves and purges.
    FOR tenant IN SELECT DISTINCT value FROM unnest(p_organization_id) value WHERE value IS NOT NULL ORDER BY value LOOP
        PERFORM pg_advisory_xact_lock_shared(hashtextextended('organization-deletion:'||tenant,0));
        PERFORM pg_advisory_xact_lock_shared(hashtextextended('organization-device-owner:'||tenant,0));
        IF EXISTS(SELECT 1 FROM organization.profile WHERE id=tenant)
            AND NOT EXISTS(SELECT 1 FROM organization.deletion_lifecycle WHERE organization_id=tenant) THEN
            allowed:=allowed||tenant;
        END IF;
    END LOOP;
    checked:=COALESCE(NULLIF(current_setting('fm.deletion_fence_checked',true),''),'[]')::jsonb;
    IF NOT checked ?& allowed THEN
        PERFORM set_config('fm.deletion_fence_checked',(SELECT jsonb_agg(DISTINCT value) FROM jsonb_array_elements_text(checked||to_jsonb(allowed)) value)::text,true);
    END IF;
    -- A batch has thousands of rows from a few devices: when each distinct device and tenant passes, so does every row.
    IF (SELECT bool_and(owner.id IS NOT NULL)
        FROM (SELECT DISTINCT device,organization_id FROM unnest(p_device,p_organization_id) pair(device,organization_id)) pair
        LEFT JOIN device.list owner ON owner.id=pair.device AND owner.organization_id=pair.organization_id
            AND owner.purge_due_at IS NULL AND pair.organization_id=ANY(allowed)) THEN
        RETURN array_fill(true,ARRAY[cardinality(p_device)]);
    END IF;
    SELECT COALESCE(array_agg(owner.id IS NOT NULL ORDER BY origin.ord),'{}'::boolean[])
    INTO kept FROM unnest(p_device,p_organization_id) WITH ORDINALITY origin(device,organization_id,ord)
    LEFT JOIN device.list owner ON owner.id=origin.device AND owner.organization_id=origin.organization_id
        AND owner.purge_due_at IS NULL AND origin.organization_id=ANY(allowed);
    RETURN kept;
END; $$;

-- Every per-device data table the purge clears, in delete order (higher first).
-- The organization deletion's catalogue names the device-owned tables; the
-- rest are per-device rows filed under the tenant.
CREATE OR REPLACE FUNCTION device.fn_purge_relations()
RETURNS TABLE (rel TEXT, col TEXT, org_col TEXT, ext_col TEXT, ord INT)
LANGUAGE sql
STABLE
AS $$
    SELECT s.relation_name, s.tenant_column::TEXT, NULL::TEXT, NULL::TEXT, s.delete_order
      FROM organization.deletion_sql_scope s
     WHERE s.ownership_kind = 'device'
    UNION ALL
    SELECT x.rel, x.col, x.org_col, x.ext_col, x.ord FROM (VALUES
        ('fm.hour_of_week_baseline', 'device', 'organization_id', NULL, 2),
        ('fm.hour_of_week_baseline_temp', 'device', 'organization_id', NULL, 2),
        ('fm.baseline_residual_day', 'device', 'organization_id', NULL, 2),
        ('fm.baseline_change_point', 'device', 'organization_id', NULL, 2),
        ('device_em.live_debug_capture', 'device', 'organization_id', NULL, 1),
        ('device.virtual_device_projected_sample', 'virtual_device_list_id', NULL, NULL, 6),
        -- Segmentby shelly_id keeps decompression to this device's own batches.
        ('device.event_log', 'device_id', NULL, 'shelly_id', 4)
    ) x(rel, col, org_col, ext_col, ord);
$$;

-- One bounded batch of a device's data, or no row when none is left.
-- Hypertables: the device's rows up to the end of the chunk that holds its
-- oldest row, filtered by the segmentby column. A window on chunk boundaries
-- removes whole compressed batches without decompressing them; a shorter
-- window would split batches and decompress them. Plain tables: at most
-- p_rows rows.
CREATE OR REPLACE FUNCTION device.fn_purge_data_batch(
    p_id INT, p_external_id VARCHAR, p_organization_id VARCHAR, p_rows INT
)
RETURNS TABLE (relation TEXT, removed BIGINT)
LANGUAGE plpgsql
AS $$
DECLARE
    v_target RECORD;
    v_time_col NAME;
    v_time_type REGTYPE;
    v_oldest TEXT;
    v_chunk_end TEXT;
    v_where TEXT;
    v_removed BIGINT;
BEGIN
    -- The caller holds the tenant keys and checked the tenant, as the batch writers do.
    PERFORM set_config('fm.deletion_fence_window', 'on', true);
    FOR v_target IN SELECT * FROM device.fn_purge_relations() ORDER BY ord DESC, rel LOOP
        CONTINUE WHEN to_regclass(v_target.rel) IS NULL;
        CONTINUE WHEN v_target.ext_col IS NOT NULL AND p_external_id IS NULL;
        v_where := format('%I = $1', v_target.col)
            || CASE WHEN v_target.org_col IS NULL THEN '' ELSE format(' AND %I = $3', v_target.org_col) END
            || CASE WHEN v_target.ext_col IS NULL THEN '' ELSE format(' AND %I = $4', v_target.ext_col) END;
        v_time_col := NULL;
        v_chunk_end := NULL;
        SELECT d.column_name, d.column_type INTO v_time_col, v_time_type
          FROM timescaledb_information.dimensions d
         WHERE format('%I.%I', d.hypertable_schema, d.hypertable_name) = v_target.rel
           AND d.dimension_number = 1;
        IF v_time_col IS NULL THEN
            EXECUTE format(
                'DELETE FROM %1$s WHERE ctid = ANY(ARRAY(SELECT ctid FROM %1$s WHERE %2$s LIMIT $2))',
                v_target.rel, v_where)
                USING p_id, p_rows, p_organization_id, p_external_id;
        ELSE
            EXECUTE format('SELECT min(%I)::TEXT FROM %s WHERE %s', v_time_col, v_target.rel, v_where)
                INTO v_oldest
                USING p_id, p_rows, p_organization_id, p_external_id;
            CONTINUE WHEN v_oldest IS NULL;
            IF v_time_type IN ('timestamptz'::REGTYPE, 'timestamp'::REGTYPE, 'date'::REGTYPE) THEN
                SELECT c.range_end::TEXT INTO v_chunk_end
                  FROM timescaledb_information.chunks c
                 WHERE format('%I.%I', c.hypertable_schema, c.hypertable_name) = v_target.rel
                   AND c.range_start <= v_oldest::TIMESTAMPTZ
                   AND c.range_end > v_oldest::TIMESTAMPTZ
                 LIMIT 1;
            ELSE
                SELECT c.range_end_integer::TEXT INTO v_chunk_end
                  FROM timescaledb_information.chunks c
                 WHERE format('%I.%I', c.hypertable_schema, c.hypertable_name) = v_target.rel
                   AND c.range_start_integer <= v_oldest::BIGINT
                   AND c.range_end_integer > v_oldest::BIGINT
                 LIMIT 1;
            END IF;
            EXECUTE format('DELETE FROM %s WHERE %s%s', v_target.rel, v_where,
                    CASE WHEN v_chunk_end IS NULL THEN ''
                         ELSE format(' AND %I < %L::%s', v_time_col, v_chunk_end, v_time_type) END)
                USING p_id, p_rows, p_organization_id, p_external_id;
        END IF;
        GET DIAGNOSTICS v_removed = ROW_COUNT;
        IF v_removed > 0 THEN
            PERFORM set_config('fm.deletion_fence_window', '', true);
            RETURN QUERY SELECT v_target.rel, v_removed;
            RETURN;
        END IF;
    END LOOP;
    PERFORM set_config('fm.deletion_fence_window', '', true);
END;
$$;

-- One purge step: a data batch of the oldest due device, or its row once its
-- data is gone. Several purgers (no Redis: every process leads) each take a
-- different device. Lock order matches the writers: deletion key, then owner key.
CREATE OR REPLACE FUNCTION device.fn_purge_step(p_rows INT, p_retry_after_ms INT)
RETURNS TABLE (
    device_id INT, external_id VARCHAR, organization_id VARCHAR, outcome TEXT,
    relation TEXT, removed BIGINT, attempts INT, error_code TEXT
)
LANGUAGE plpgsql
AS $$
#variable_conflict use_column
DECLARE
    v_candidate RECORD;
    v_id INT;
    v_ext VARCHAR;
    v_org VARCHAR;
    v_rel TEXT;
    v_removed BIGINT;
BEGIN
    FOR v_candidate IN
        SELECT d.id, d.external_id, d.organization_id
          FROM device.list d
         WHERE d.purge_due_at <= now()
           AND NOT EXISTS (
               SELECT 1 FROM organization.deletion_lifecycle l
                WHERE l.organization_id = d.organization_id
           )
         ORDER BY d.purge_due_at, d.id
         LIMIT 16
    LOOP
        IF pg_try_advisory_xact_lock(hashtextextended('device-purge:' || v_candidate.id, 0)) THEN
            v_id := v_candidate.id;
            v_ext := v_candidate.external_id;
            v_org := v_candidate.organization_id;
            EXIT;
        END IF;
    END LOOP;
    IF v_id IS NULL THEN
        RETURN;
    END IF;
    BEGIN
        IF v_org IS NOT NULL THEN
            PERFORM pg_advisory_xact_lock_shared(hashtextextended('organization-deletion:' || v_org, 0));
            IF EXISTS (SELECT 1 FROM organization.deletion_lifecycle l WHERE l.organization_id = v_org) THEN
                RETURN QUERY SELECT v_id, v_ext, v_org, 'skipped'::TEXT, NULL::TEXT, 0::BIGINT, NULL::INT, NULL::TEXT;
                RETURN;
            END IF;
        END IF;
        PERFORM organization.fn_device_owner_lock(v_id);
        SELECT b.relation, b.removed INTO v_rel, v_removed
          FROM device.fn_purge_data_batch(v_id, v_ext, v_org, p_rows) b;
        IF v_rel IS NOT NULL THEN
            RETURN QUERY SELECT v_id, v_ext, v_org, 'batch'::TEXT, v_rel, v_removed, NULL::INT, NULL::TEXT;
            RETURN;
        END IF;
        PERFORM device.fn_full_delete(v_id);
        RETURN QUERY SELECT v_id, v_ext, v_org, 'purged'::TEXT, NULL::TEXT, 0::BIGINT, NULL::INT, NULL::TEXT;
    EXCEPTION WHEN OTHERS THEN
        -- Lost a lock race: the caller retries soon; not a failure of this device.
        IF SQLSTATE IN ('40001', '40P01', '55P03') THEN
            RETURN QUERY SELECT v_id, v_ext, v_org, 'busy'::TEXT, NULL::TEXT, 0::BIGINT, NULL::INT, SQLSTATE::TEXT;
            RETURN;
        END IF;
        RETURN QUERY
        UPDATE device.list d
           SET purge_attempts = COALESCE(d.purge_attempts, 0) + 1,
               purge_error = SQLSTATE,
               purge_due_at = now() + make_interval(secs => p_retry_after_ms / 1000.0)
         WHERE d.id = v_id
        RETURNING d.id, d.external_id, d.organization_id, 'failed'::TEXT, NULL::TEXT,
                  0::BIGINT, d.purge_attempts, SQLSTATE::TEXT;
    END;
END;
$$;

-- The stuck check also names the oldest device, for its one audit row.
CREATE OR REPLACE FUNCTION device.fn_purge_stats(p_stuck_attempts INT)
RETURNS TABLE (
    pending BIGINT, oldest_age_s DOUBLE PRECISION, stuck BIGINT,
    oldest_external_id VARCHAR, oldest_organization_id VARCHAR
)
LANGUAGE sql
STABLE
AS $$
    WITH marked AS (
        SELECT d.external_id, d.organization_id, d.purge_attempts,
               COALESCE(d.purge_marked_at, d.purge_due_at) AS marked_at
          FROM device.list d
         WHERE d.purge_due_at IS NOT NULL
    ), oldest AS (
        SELECT external_id, organization_id, marked_at FROM marked
         ORDER BY marked_at LIMIT 1
    )
    SELECT (SELECT count(*) FROM marked),
           COALESCE((SELECT EXTRACT(EPOCH FROM now() - marked_at) FROM oldest), 0)::DOUBLE PRECISION,
           (SELECT count(*) FROM marked WHERE purge_attempts >= p_stuck_attempts),
           (SELECT external_id FROM oldest),
           (SELECT organization_id FROM oldest);
$$;

-- External ids waiting for purge: every process drops them from memory.
CREATE OR REPLACE FUNCTION device.fn_list_marked_for_purge()
RETURNS TABLE (external_id VARCHAR)
LANGUAGE sql
STABLE
AS $$
    SELECT d.external_id FROM device.list d
     WHERE d.purge_due_at IS NOT NULL AND d.external_id IS NOT NULL;
$$;

-- A deleted device keeps its identity and owner until purged: no replacement,
-- release or move. P0002 is the stable code callers map to not found.
CREATE OR REPLACE FUNCTION device.fn_refuse_marked_identity_change()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'device deleted';
END;
$$;

DROP TRIGGER IF EXISTS device_list_refuse_marked_identity_change ON device.list;
CREATE TRIGGER device_list_refuse_marked_identity_change
BEFORE UPDATE OF external_id, organization_id ON device.list
FOR EACH ROW
WHEN (OLD.purge_due_at IS NOT NULL
      AND (NEW.external_id IS DISTINCT FROM OLD.external_id
           OR NEW.organization_id IS DISTINCT FROM OLD.organization_id))
EXECUTE FUNCTION device.fn_refuse_marked_identity_change();

-- A full load skips deleted devices so boot does not bring them back into
-- memory; lookups by id still see them, so ingress keeps refusing them.
CREATE OR REPLACE FUNCTION device.fn_fetch(
    p_external_id VARCHAR(50) DEFAULT NULL,
    p_id INT DEFAULT NULL,
    p_control_access SMALLINT DEFAULT NULL
) RETURNS table (
        external_id VARCHAR(50),
        id INT,
        control_access SMALLINT,
        created TIMESTAMPTZ,
        updated TIMESTAMPTZ,
        jdoc JSONB
    )
AS
$$
BEGIN
    RETURN QUERY (
        SELECT
            d.external_id,
            d.id,
            d.control_access,
            d.created,
            d.updated,
            d.jdoc
        FROM
            device.list d
        WHERE
            d.kind = 'physical'
            AND (p_control_access IS NULL OR d.control_access = p_control_access)
            AND (p_external_id IS NULL OR d.external_id = p_external_id)
            AND (p_id IS NULL OR d.id = p_id)
            AND (p_external_id IS NOT NULL OR p_id IS NOT NULL OR d.purge_due_at IS NULL)
    );
END;
$$
LANGUAGE plpgsql;

-- Plain filter: the reconcile reads a few thousand rows every few minutes.
CREATE OR REPLACE FUNCTION device.fn_list_row_versions()
RETURNS TABLE (
    external_id VARCHAR(50),
    id INT,
    updated TIMESTAMPTZ
)
LANGUAGE sql
STABLE
AS $$
    SELECT d.external_id, d.id, d.updated
      FROM device.list d
     WHERE d.kind = 'physical'
       AND d.purge_due_at IS NULL;
$$;

--------------DOWN
-- Marked devices that were not purged yet become plain retired, denied
-- devices; data the worker already purged is gone.
CREATE OR REPLACE FUNCTION device.fn_list_row_versions()
RETURNS TABLE (
    external_id VARCHAR(50),
    id INT,
    updated TIMESTAMPTZ
)
LANGUAGE sql
STABLE
AS $$
    SELECT d.external_id, d.id, d.updated
      FROM device.list d
     WHERE d.kind = 'physical';
$$;

CREATE OR REPLACE FUNCTION device.fn_fetch(
    p_external_id VARCHAR(50) DEFAULT NULL,
    p_id INT DEFAULT NULL,
    p_control_access SMALLINT DEFAULT NULL
) RETURNS table (
        external_id VARCHAR(50),
        id INT,
        control_access SMALLINT,
        created TIMESTAMPTZ,
        updated TIMESTAMPTZ,
        jdoc JSONB
    )
AS
$$
BEGIN
    RETURN QUERY (
        SELECT
            d.external_id,
            d.id,
            d.control_access,
            d.created,
            d.updated,
            d.jdoc
        FROM
            device.list d
        WHERE
            d.kind = 'physical'
            AND (p_control_access IS NULL OR d.control_access = p_control_access)
            AND (p_external_id IS NULL OR d.external_id = p_external_id)
            AND (p_id IS NULL OR d.id = p_id)
    );
END;
$$
LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION organization.fn_deletion_origin_keep(p_device int[],p_organization_id text[])
RETURNS boolean[] LANGUAGE plpgsql AS $$ DECLARE tenant text; allowed text[]:='{}'; checked jsonb; kept boolean[]; BEGIN
    IF cardinality(p_device) IS DISTINCT FROM cardinality(p_organization_id) THEN
        RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='origin arrays must have equal lengths';
    END IF;
    -- Once per tenant, not per row: the deletion key holds off admission, the owner key holds off moves and purges.
    FOR tenant IN SELECT DISTINCT value FROM unnest(p_organization_id) value WHERE value IS NOT NULL ORDER BY value LOOP
        PERFORM pg_advisory_xact_lock_shared(hashtextextended('organization-deletion:'||tenant,0));
        PERFORM pg_advisory_xact_lock_shared(hashtextextended('organization-device-owner:'||tenant,0));
        IF EXISTS(SELECT 1 FROM organization.profile WHERE id=tenant)
            AND NOT EXISTS(SELECT 1 FROM organization.deletion_lifecycle WHERE organization_id=tenant) THEN
            allowed:=allowed||tenant;
        END IF;
    END LOOP;
    checked:=COALESCE(NULLIF(current_setting('fm.deletion_fence_checked',true),''),'[]')::jsonb;
    IF NOT checked ?& allowed THEN
        PERFORM set_config('fm.deletion_fence_checked',(SELECT jsonb_agg(DISTINCT value) FROM jsonb_array_elements_text(checked||to_jsonb(allowed)) value)::text,true);
    END IF;
    -- A batch has thousands of rows from a few devices: when each distinct device and tenant passes, so does every row.
    IF (SELECT bool_and(owner.id IS NOT NULL)
        FROM (SELECT DISTINCT device,organization_id FROM unnest(p_device,p_organization_id) pair(device,organization_id)) pair
        LEFT JOIN device.list owner ON owner.id=pair.device AND owner.organization_id=pair.organization_id
            AND pair.organization_id=ANY(allowed)) THEN
        RETURN array_fill(true,ARRAY[cardinality(p_device)]);
    END IF;
    SELECT COALESCE(array_agg(owner.id IS NOT NULL ORDER BY origin.ord),'{}'::boolean[])
    INTO kept FROM unnest(p_device,p_organization_id) WITH ORDINALITY origin(device,organization_id,ord)
    LEFT JOIN device.list owner ON owner.id=origin.device AND owner.organization_id=origin.organization_id
        AND origin.organization_id=ANY(allowed);
    RETURN kept;
END; $$;

CREATE OR REPLACE FUNCTION device.fn_fetch_denied(
    p_organization_id VARCHAR
) RETURNS TABLE (
        external_id VARCHAR(50),
        id INT,
        control_access SMALLINT,
        created TIMESTAMPTZ,
        updated TIMESTAMPTZ,
        jdoc JSONB
    )
LANGUAGE sql
STABLE
AS $$
    SELECT d.external_id, d.id, d.control_access, d.created, d.updated, d.jdoc
      FROM device.list d
     WHERE d.kind = 'physical'
       AND d.control_access = 2
       AND d.organization_id = p_organization_id;
$$;

CREATE OR REPLACE FUNCTION device.fn_restore(p_id INT)
RETURNS void
AS
$$
BEGIN
    UPDATE device.list SET deleted_at = NULL
     WHERE id = p_id AND deleted_at IS NOT NULL;
END;
$$
LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION device.fn_list_retired(p_organization_id VARCHAR)
RETURNS TABLE (
    id INT,
    external_id VARCHAR,
    organization_id VARCHAR,
    kind VARCHAR,
    deleted_at TIMESTAMPTZ
)
AS
$$
    SELECT id, external_id, organization_id, kind, deleted_at
      FROM device.list
     WHERE organization_id = p_organization_id
       AND deleted_at IS NOT NULL
     ORDER BY deleted_at DESC;
$$
LANGUAGE sql STABLE;

DROP TRIGGER IF EXISTS device_list_refuse_marked_identity_change ON device.list;
DROP FUNCTION IF EXISTS device.fn_refuse_marked_identity_change();
DROP FUNCTION IF EXISTS device.fn_list_marked_for_purge();
DROP FUNCTION IF EXISTS device.fn_purge_stats(INT);
DROP FUNCTION IF EXISTS device.fn_purge_step(INT, INT);
DROP FUNCTION IF EXISTS device.fn_purge_data_batch(INT, VARCHAR, VARCHAR, INT);
DROP FUNCTION IF EXISTS device.fn_purge_relations();
DROP TRIGGER IF EXISTS device_list_keep_purge_denied ON device.list;
DROP FUNCTION IF EXISTS device.fn_keep_purge_denied();
DROP FUNCTION IF EXISTS device.fn_mark_for_purge(INT);
DROP INDEX IF EXISTS device.idx_device_list_purge_due;
ALTER TABLE device.list DROP COLUMN IF EXISTS purge_error;
ALTER TABLE device.list DROP COLUMN IF EXISTS purge_attempts;
ALTER TABLE device.list DROP COLUMN IF EXISTS purge_marked_at;
ALTER TABLE device.list DROP COLUMN IF EXISTS purge_due_at;
