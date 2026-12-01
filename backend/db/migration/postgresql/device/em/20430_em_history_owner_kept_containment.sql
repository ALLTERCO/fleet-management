--------------UP
-- The owner wrapper tested "every row's device is kept" by joining one row per reading to the kept devices:
-- 2.1 ms per history call of about 3,800 readings. Array containment against the 1-4 kept devices gives the
-- same answer (a NULL device is never contained, as it matched no kept device) without a row per reading. A
-- NULL reading array still takes the first branch and fails there as before. Same kept rows.
-- Research: report/local-ci/scale-tests/sweep-cut/notes.md.
SET search_path TO device_em, public;

-- One owner per device with rows.
CREATE OR REPLACE FUNCTION device_em.fn_append_stats_synced_batch_v7_owner_fenced(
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
    p_grace_ms         INTEGER,
    p_owner_device          INT[],
    p_owner_organization_id TEXT[],
    p_sync_organization_id  TEXT[],
    p_gap_organization_id   TEXT[]
)
RETURNS TABLE (stored BIGINT, fenced_rows INTEGER, fenced_leases UUID[])
LANGUAGE plpgsql
AS $$
DECLARE
    -- Owners first, then pulls and gaps: the tenant lock order of the per-reading wrapper.
    keep_owner BOOLEAN[] := organization.fn_deletion_origin_keep(p_owner_device, p_owner_organization_id);
    keep_sync  BOOLEAN[] := organization.fn_deletion_origin_keep(p_sync_device, p_sync_organization_id);
    keep_gap   BOOLEAN[] := organization.fn_deletion_origin_keep(p_gap_device, p_gap_organization_id);
    -- A device is kept when every owner listed for it is kept; a row of an unlisted device has no owner.
    kept       INT[] := ARRAY(SELECT k.device FROM unnest(p_owner_device, keep_owner) AS k(device, ok)
                               GROUP BY k.device HAVING bool_and(k.ok));
    keep_rows  BOOLEAN[];
BEGIN
    IF COALESCE(p_device <@ kept, p_device IS NULL) THEN
        keep_rows := array_fill(TRUE, ARRAY[cardinality(p_device)]);
    ELSE
        keep_rows := ARRAY(SELECT COALESCE(r.device = ANY(kept), FALSE)
                             FROM unnest(p_device) WITH ORDINALITY AS r(device, ord) ORDER BY r.ord);
    END IF;
    RETURN QUERY SELECT * FROM device_em.fn_append_stats_synced_batch_v7_kept_fenced(
        p_device, p_tag, p_domain, p_phase, p_channel, p_ts, p_val, p_source, p_sync_device, p_sync_created,
        p_sync_channel, p_period, p_gap_device, p_gap_channel, p_gap_from, p_gap_to, p_close_grace_ms,
        p_late_debounce_ms, p_fence_device, p_fence_id, p_fence_epoch, p_fence_lease, p_enforce, p_grace_ms,
        keep_rows, keep_sync, keep_gap);
END;
$$;
--------------DOWN
SET search_path TO device_em, public;

-- One owner per device with rows.
CREATE OR REPLACE FUNCTION device_em.fn_append_stats_synced_batch_v7_owner_fenced(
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
    p_grace_ms         INTEGER,
    p_owner_device          INT[],
    p_owner_organization_id TEXT[],
    p_sync_organization_id  TEXT[],
    p_gap_organization_id   TEXT[]
)
RETURNS TABLE (stored BIGINT, fenced_rows INTEGER, fenced_leases UUID[])
LANGUAGE plpgsql
AS $$
DECLARE
    -- Owners first, then pulls and gaps: the tenant lock order of the per-reading wrapper.
    keep_owner BOOLEAN[] := organization.fn_deletion_origin_keep(p_owner_device, p_owner_organization_id);
    keep_sync  BOOLEAN[] := organization.fn_deletion_origin_keep(p_sync_device, p_sync_organization_id);
    keep_gap   BOOLEAN[] := organization.fn_deletion_origin_keep(p_gap_device, p_gap_organization_id);
    -- A device is kept when every owner listed for it is kept; a row of an unlisted device has no owner.
    kept       INT[] := ARRAY(SELECT k.device FROM unnest(p_owner_device, keep_owner) AS k(device, ok)
                               GROUP BY k.device HAVING bool_and(k.ok));
    keep_rows  BOOLEAN[];
BEGIN
    IF NOT EXISTS (SELECT 1 FROM unnest(p_device) AS r(device)
                     LEFT JOIN unnest(kept) AS k(device) ON k.device = r.device
                    WHERE k.device IS NULL) THEN
        keep_rows := array_fill(TRUE, ARRAY[cardinality(p_device)]);
    ELSE
        keep_rows := ARRAY(SELECT COALESCE(r.device = ANY(kept), FALSE)
                             FROM unnest(p_device) WITH ORDINALITY AS r(device, ord) ORDER BY r.ord);
    END IF;
    RETURN QUERY SELECT * FROM device_em.fn_append_stats_synced_batch_v7_kept_fenced(
        p_device, p_tag, p_domain, p_phase, p_channel, p_ts, p_val, p_source, p_sync_device, p_sync_created,
        p_sync_channel, p_period, p_gap_device, p_gap_channel, p_gap_from, p_gap_to, p_close_grace_ms,
        p_late_debounce_ms, p_fence_device, p_fence_id, p_fence_epoch, p_fence_lease, p_enforce, p_grace_ms,
        keep_rows, keep_sync, keep_gap);
END;
$$;
