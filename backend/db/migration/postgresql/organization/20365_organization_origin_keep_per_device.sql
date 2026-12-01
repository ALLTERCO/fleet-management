--------------UP
-- The history wrapper looked up the owner once per row and copied every row array even when all rows were kept,
-- about a fifth of a history write. Owners are now checked once per device and tenant, and a batch whose rows are
-- all kept is passed on as it came. A mixed batch takes the old per-row lookup. Locks, their order and the kept
-- array are unchanged.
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
    -- All rows kept and every row array as long as the rows: fn_keep would hand back the same elements in order.
    IF NOT COALESCE(true=ALL(keep_rows) AND cardinality(p_device)=ALL(ARRAY[cardinality(p_tag),cardinality(p_domain),
            cardinality(p_phase),cardinality(p_channel),cardinality(p_ts),cardinality(p_val),
            COALESCE(cardinality(p_period),cardinality(p_device))]),false) THEN
        p_device:=device.fn_keep(p_device,keep_rows);
        p_tag:=device.fn_keep(p_tag,keep_rows);
        p_domain:=device.fn_keep(p_domain,keep_rows);
        p_phase:=device.fn_keep(p_phase,keep_rows);
        p_channel:=device.fn_keep(p_channel,keep_rows);
        p_ts:=device.fn_keep(p_ts,keep_rows);
        p_val:=device.fn_keep(p_val,keep_rows);
        p_period:=device.fn_keep(p_period,keep_rows);
    END IF;
    p_sync_device:=device.fn_keep(p_sync_device,keep_sync);
    p_sync_created:=device.fn_keep(p_sync_created,keep_sync);
    p_sync_channel:=device.fn_keep(p_sync_channel,keep_sync);
    p_gap_device:=device.fn_keep(p_gap_device,keep_gap);
    p_gap_channel:=device.fn_keep(p_gap_channel,keep_gap);
    p_gap_from:=device.fn_keep(p_gap_from,keep_gap);
    p_gap_to:=device.fn_keep(p_gap_to,keep_gap);
    -- Every row below belongs to a kept device, checked once above.
    PERFORM set_config('fm.deletion_fence_window','on',true);
    RETURN QUERY SELECT * FROM device_em.fn_append_stats_synced_batch_v7_fenced(p_device,p_tag,p_domain,p_phase,p_channel,p_ts,p_val,p_source,p_sync_device,p_sync_created,p_sync_channel,p_period,p_gap_device,p_gap_channel,p_gap_from,p_gap_to,p_close_grace_ms,p_late_debounce_ms,p_fence_device,p_fence_id,p_fence_epoch,p_fence_lease,p_enforce,p_grace_ms);
    PERFORM set_config('fm.deletion_fence_window','',true);
END; $$;

--------------DOWN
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
    SELECT COALESCE(array_agg(owner.id IS NOT NULL ORDER BY origin.ord),'{}'::boolean[])
    INTO kept FROM unnest(p_device,p_organization_id) WITH ORDINALITY origin(device,organization_id,ord)
    LEFT JOIN device.list owner ON owner.id=origin.device AND owner.organization_id=origin.organization_id
        AND origin.organization_id=ANY(allowed);
    RETURN kept;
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
    -- Every row below belongs to a kept device, checked once above.
    PERFORM set_config('fm.deletion_fence_window','on',true);
    RETURN QUERY SELECT * FROM device_em.fn_append_stats_synced_batch_v7_fenced(p_device,p_tag,p_domain,p_phase,p_channel,p_ts,p_val,p_source,p_sync_device,p_sync_created,p_sync_channel,p_period,p_gap_device,p_gap_channel,p_gap_from,p_gap_to,p_close_grace_ms,p_late_debounce_ms,p_fence_device,p_fence_id,p_fence_epoch,p_fence_lease,p_enforce,p_grace_ms);
    PERFORM set_config('fm.deletion_fence_window','',true);
END; $$;
