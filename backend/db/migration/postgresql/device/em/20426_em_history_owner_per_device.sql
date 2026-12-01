--------------UP
-- The history wrapper took one organization id per reading, about 20,000 strings per call, and hashed them all
-- to find a few owners: 1.8-5.6 us per reading. A new wrapper takes one owner per device and keeps a row when
-- its device's owner is kept: the same kept rows, tenant locks and fence state. Both wrappers now share the
-- part after the owner check. The per-reading wrapper stays for app processes of the previous version.
-- Research: report/local-ci/scale-tests/cpu/notes.md proposal 2.
SET search_path TO device_em, public;

-- Rows, pulls and gaps whose owners the caller checked: keeps them and writes inside the fence window.
CREATE OR REPLACE FUNCTION device_em.fn_append_stats_synced_batch_v7_kept_fenced(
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
    p_keep_rows        BOOLEAN[],
    p_keep_sync        BOOLEAN[],
    p_keep_gap         BOOLEAN[]
)
RETURNS TABLE (stored BIGINT, fenced_rows INTEGER, fenced_leases UUID[])
LANGUAGE plpgsql
AS $$
BEGIN
    -- All rows kept and every row array as long as the rows: fn_keep would hand back the same elements in order.
    IF NOT COALESCE(true = ALL(p_keep_rows) AND cardinality(p_device) = ALL(ARRAY[cardinality(p_tag),
            cardinality(p_domain), cardinality(p_phase), cardinality(p_channel), cardinality(p_ts), cardinality(p_val),
            COALESCE(cardinality(p_period), cardinality(p_device))]), FALSE) THEN
        p_device := device.fn_keep(p_device, p_keep_rows);
        p_tag := device.fn_keep(p_tag, p_keep_rows);
        p_domain := device.fn_keep(p_domain, p_keep_rows);
        p_phase := device.fn_keep(p_phase, p_keep_rows);
        p_channel := device.fn_keep(p_channel, p_keep_rows);
        p_ts := device.fn_keep(p_ts, p_keep_rows);
        p_val := device.fn_keep(p_val, p_keep_rows);
        p_period := device.fn_keep(p_period, p_keep_rows);
    END IF;
    p_sync_device := device.fn_keep(p_sync_device, p_keep_sync);
    p_sync_created := device.fn_keep(p_sync_created, p_keep_sync);
    p_sync_channel := device.fn_keep(p_sync_channel, p_keep_sync);
    p_gap_device := device.fn_keep(p_gap_device, p_keep_gap);
    p_gap_channel := device.fn_keep(p_gap_channel, p_keep_gap);
    p_gap_from := device.fn_keep(p_gap_from, p_keep_gap);
    p_gap_to := device.fn_keep(p_gap_to, p_keep_gap);
    -- Every row below belongs to a kept device, checked by the caller.
    PERFORM set_config('fm.deletion_fence_window', 'on', true);
    RETURN QUERY SELECT * FROM device_em.fn_append_stats_synced_batch_v7_fenced(
        p_device, p_tag, p_domain, p_phase, p_channel, p_ts, p_val, p_source, p_sync_device, p_sync_created,
        p_sync_channel, p_period, p_gap_device, p_gap_channel, p_gap_from, p_gap_to, p_close_grace_ms,
        p_late_debounce_ms, p_fence_device, p_fence_id, p_fence_epoch, p_fence_lease, p_enforce, p_grace_ms);
    PERFORM set_config('fm.deletion_fence_window', '', true);
END;
$$;

-- One owner per reading (previous app version).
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
    p_grace_ms         INTEGER,
    p_organization_id      TEXT[],
    p_sync_organization_id TEXT[],
    p_gap_organization_id  TEXT[]
)
RETURNS TABLE (stored BIGINT, fenced_rows INTEGER, fenced_leases UUID[])
LANGUAGE plpgsql
AS $$
DECLARE
    keep_rows BOOLEAN[] := organization.fn_deletion_origin_keep(p_device, p_organization_id);
    keep_sync BOOLEAN[] := organization.fn_deletion_origin_keep(p_sync_device, p_sync_organization_id);
    keep_gap  BOOLEAN[] := organization.fn_deletion_origin_keep(p_gap_device, p_gap_organization_id);
BEGIN
    RETURN QUERY SELECT * FROM device_em.fn_append_stats_synced_batch_v7_kept_fenced(
        p_device, p_tag, p_domain, p_phase, p_channel, p_ts, p_val, p_source, p_sync_device, p_sync_created,
        p_sync_channel, p_period, p_gap_device, p_gap_channel, p_gap_from, p_gap_to, p_close_grace_ms,
        p_late_debounce_ms, p_fence_device, p_fence_id, p_fence_epoch, p_fence_lease, p_enforce, p_grace_ms,
        keep_rows, keep_sync, keep_gap);
END;
$$;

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
--------------DOWN
SET search_path TO device_em, public;

DROP FUNCTION IF EXISTS device_em.fn_append_stats_synced_batch_v7_owner_fenced(
    INT[], VARCHAR(30)[], VARCHAR(16)[], VARCHAR(1)[], SMALLINT[], BIGINT[], REAL[], VARCHAR(16), INT[], BIGINT[],
    INT[], INT[], INT[], INT[], BIGINT[], BIGINT[], INT, INT, INT[], TEXT[], BIGINT[], UUID[], BOOLEAN, INTEGER,
    INT[], TEXT[], TEXT[], TEXT[]);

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


DROP FUNCTION IF EXISTS device_em.fn_append_stats_synced_batch_v7_kept_fenced(
    INT[], VARCHAR(30)[], VARCHAR(16)[], VARCHAR(1)[], SMALLINT[], BIGINT[], REAL[], VARCHAR(16), INT[], BIGINT[],
    INT[], INT[], INT[], INT[], BIGINT[], BIGINT[], INT, INT, INT[], TEXT[], BIGINT[], UUID[], BOOLEAN, INTEGER,
    BOOLEAN[], BOOLEAN[], BOOLEAN[]);
