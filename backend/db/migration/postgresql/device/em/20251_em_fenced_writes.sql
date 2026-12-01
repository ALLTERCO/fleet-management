--------------UP
-- EM writes behind the connection fence. The fence arrays name one entry per
-- connection: its device.list id, external id, epoch and lease. Rows of a
-- device with no entry come from no connection and pass. Each wrapper calls
-- the unchanged function with the rows the fence keeps; fence off calls the
-- old functions directly.

-- A late reading older than the stored one is not a meter reset: the counter
-- moves only forward in time. A new name, so fence off keeps the old function.
CREATE OR REPLACE FUNCTION device_em.fn_upsert_lifetime_ordered(
    p_device INT[],
    p_channel SMALLINT[],
    p_tag VARCHAR(30)[],
    p_cumulative NUMERIC[],
    p_ts BIGINT[],
    p_domain VARCHAR(16)[]
)
RETURNS INT
AS $$
DECLARE
    v_resets INT;
BEGIN
    WITH latest AS (
        SELECT DISTINCT ON (u.device, u.channel, u.tag, u.domain)
            u.device, u.channel, u.tag, u.domain, u.cumulative,
            to_timestamp(u._ts) AS seen_at
        FROM unnest(p_device, p_channel, p_tag, p_cumulative, p_ts, p_domain)
            AS u(device, channel, tag, cumulative, _ts, domain)
        ORDER BY u.device, u.channel, u.tag, u.domain, u._ts DESC
    )
    SELECT COALESCE(COUNT(*), 0)::INT INTO v_resets
    FROM latest l
    JOIN device_em.lifetime_counters c
        ON c.device = l.device
       AND c.channel = l.channel
       AND c.tag = l.tag
       AND c.domain = l.domain
    WHERE l.cumulative < c.last_value_wh
      AND l.seen_at > c.last_seen_ts;

    WITH latest_per_key AS (
        SELECT DISTINCT ON (u.device, u.channel, u.tag, u.domain)
            u.device,
            u.channel,
            u.tag,
            u.domain,
            u.cumulative AS last_value_wh,
            to_timestamp(u._ts) AS seen_at
        FROM unnest(p_device, p_channel, p_tag, p_cumulative, p_ts, p_domain)
            AS u(device, channel, tag, cumulative, _ts, domain)
        ORDER BY u.device, u.channel, u.tag, u.domain, u._ts DESC
    )
    INSERT INTO device_em.lifetime_counters (
        device, channel, tag, domain, last_value_wh, lifetime_offset_wh,
        last_seen_ts, last_reset_ts, reset_count
    )
    SELECT
        device, channel, tag, domain, last_value_wh, 0, seen_at, NULL, 0
    FROM latest_per_key
    ON CONFLICT (device, channel, tag, domain) DO UPDATE SET
        last_value_wh = EXCLUDED.last_value_wh,
        lifetime_offset_wh = device_em.lifetime_counters.lifetime_offset_wh
            + CASE
                WHEN EXCLUDED.last_value_wh < device_em.lifetime_counters.last_value_wh
                THEN device_em.lifetime_counters.last_value_wh
                ELSE 0
              END,
        last_seen_ts = EXCLUDED.last_seen_ts,
        last_reset_ts = CASE
            WHEN EXCLUDED.last_value_wh < device_em.lifetime_counters.last_value_wh
            THEN EXCLUDED.last_seen_ts
            ELSE device_em.lifetime_counters.last_reset_ts
          END,
        reset_count = device_em.lifetime_counters.reset_count
            + CASE
                WHEN EXCLUDED.last_value_wh < device_em.lifetime_counters.last_value_wh
                THEN 1
                ELSE 0
              END
    WHERE EXCLUDED.last_seen_ts > device_em.lifetime_counters.last_seen_ts;

    RETURN COALESCE(v_resets, 0);
END;
$$
LANGUAGE plpgsql;


-- Lifetime counters are device state: strict fence.
CREATE OR REPLACE FUNCTION device_em.fn_upsert_lifetime_fenced(
    p_device INT[],
    p_channel SMALLINT[],
    p_tag VARCHAR(30)[],
    p_cumulative NUMERIC[],
    p_ts BIGINT[],
    p_domain VARCHAR(16)[],
    p_fence_device INT[],
    p_fence_id TEXT[],
    p_fence_epoch BIGINT[],
    p_fence_lease UUID[],
    p_enforce BOOLEAN
)
RETURNS TABLE (resets INT, fenced_rows INTEGER, fenced_leases UUID[])
LANGUAGE plpgsql
AS $$
#variable_conflict use_column
DECLARE
    v_keep BOOLEAN[];
BEGIN
    fenced_leases := device.fn_connection_fence(
        p_fence_id, p_fence_epoch, p_fence_lease, true, 0
    );
    fenced_rows := 0;
    IF cardinality(fenced_leases) > 0 THEN
        v_keep := device.fn_fence_keep(
            p_device, p_fence_device, p_fence_lease, fenced_leases
        );
        fenced_rows := cardinality(array_positions(v_keep, false));
        IF p_enforce THEN
            p_channel := device.fn_keep(p_channel, v_keep);
            p_tag := device.fn_keep(p_tag, v_keep);
            p_cumulative := device.fn_keep(p_cumulative, v_keep);
            p_ts := device.fn_keep(p_ts, v_keep);
            p_domain := device.fn_keep(p_domain, v_keep);
            p_device := device.fn_keep(p_device, v_keep);
        END IF;
    END IF;
    resets := device_em.fn_upsert_lifetime_ordered(
        p_device, p_channel, p_tag, p_cumulative, p_ts, p_domain
    );
    RETURN NEXT;
END;
$$;

-- Counter readings are device facts: non-strict fence with the late grace.
CREATE OR REPLACE FUNCTION device_em.fn_em_counter_reading_push_fenced(
    p_device INT[],
    p_channel SMALLINT[],
    p_meter_id VARCHAR(50)[],
    p_meter_ts DOUBLE PRECISION[],
    p_received_at DOUBLE PRECISION[],
    p_act_wh DOUBLE PRECISION[],
    p_act_ret_wh DOUBLE PRECISION[],
    p_fence_device INT[],
    p_fence_id TEXT[],
    p_fence_epoch BIGINT[],
    p_fence_lease UUID[],
    p_enforce BOOLEAN,
    p_grace_ms INTEGER
)
RETURNS TABLE (written INT, fenced_rows INTEGER, fenced_leases UUID[])
LANGUAGE plpgsql
AS $$
#variable_conflict use_column
DECLARE
    v_keep BOOLEAN[];
BEGIN
    fenced_leases := device.fn_connection_fence(
        p_fence_id, p_fence_epoch, p_fence_lease, false, p_grace_ms
    );
    fenced_rows := 0;
    IF cardinality(fenced_leases) > 0 THEN
        v_keep := device.fn_fence_keep(
            p_device, p_fence_device, p_fence_lease, fenced_leases
        );
        fenced_rows := cardinality(array_positions(v_keep, false));
        IF p_enforce THEN
            p_channel := device.fn_keep(p_channel, v_keep);
            p_meter_id := device.fn_keep(p_meter_id, v_keep);
            p_meter_ts := device.fn_keep(p_meter_ts, v_keep);
            p_received_at := device.fn_keep(p_received_at, v_keep);
            p_act_wh := device.fn_keep(p_act_wh, v_keep);
            p_act_ret_wh := device.fn_keep(p_act_ret_wh, v_keep);
            p_device := device.fn_keep(p_device, v_keep);
        END IF;
    END IF;
    written := device_em.fn_em_counter_reading_push(
        p_device, p_channel, p_meter_id, p_meter_ts, p_received_at,
        p_act_wh, p_act_ret_wh
    );
    RETURN NEXT;
END;
$$;

-- Synced meter records are device facts: non-strict fence. Rows, bookmark
-- claims and gaps of a fenced device are all left out, so its bookmark moves
-- only through stored records. Callers send one lease per device per batch.
CREATE OR REPLACE FUNCTION device_em.fn_append_stats_synced_batch_v7_fenced(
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
)
RETURNS TABLE (stored BIGINT, fenced_rows INTEGER, fenced_leases UUID[])
LANGUAGE plpgsql
AS $$
#variable_conflict use_column
DECLARE
    v_keep BOOLEAN[];
    v_sync BOOLEAN[];
    v_gap BOOLEAN[];
BEGIN
    fenced_leases := device.fn_connection_fence(
        p_fence_id, p_fence_epoch, p_fence_lease, false, p_grace_ms
    );
    fenced_rows := 0;
    IF cardinality(fenced_leases) > 0 THEN
        v_keep := device.fn_fence_keep(
            p_device, p_fence_device, p_fence_lease, fenced_leases
        );
        fenced_rows := cardinality(array_positions(v_keep, false));
        IF p_enforce THEN
            v_sync := device.fn_fence_keep(
                p_sync_device, p_fence_device, p_fence_lease, fenced_leases
            );
            v_gap := device.fn_fence_keep(
                p_gap_device, p_fence_device, p_fence_lease, fenced_leases
            );
            p_tag := device.fn_keep(p_tag, v_keep);
            p_domain := device.fn_keep(p_domain, v_keep);
            p_phase := device.fn_keep(p_phase, v_keep);
            p_channel := device.fn_keep(p_channel, v_keep);
            p_ts := device.fn_keep(p_ts, v_keep);
            p_val := device.fn_keep(p_val, v_keep);
            p_period := device.fn_keep(p_period, v_keep);
            p_device := device.fn_keep(p_device, v_keep);
            p_sync_created := device.fn_keep(p_sync_created, v_sync);
            p_sync_channel := device.fn_keep(p_sync_channel, v_sync);
            p_sync_device := device.fn_keep(p_sync_device, v_sync);
            p_gap_channel := device.fn_keep(p_gap_channel, v_gap);
            p_gap_from := device.fn_keep(p_gap_from, v_gap);
            p_gap_to := device.fn_keep(p_gap_to, v_gap);
            p_gap_device := device.fn_keep(p_gap_device, v_gap);
        END IF;
    END IF;
    stored := device_em.fn_append_stats_synced_batch_v7(
        p_device, p_tag, p_domain, p_phase, p_channel, p_ts, p_val, p_source,
        p_sync_device, p_sync_created, p_sync_channel, p_period,
        p_gap_device, p_gap_channel, p_gap_from, p_gap_to,
        p_close_grace_ms, p_late_debounce_ms
    );
    RETURN NEXT;
END;
$$;

--------------DOWN
-- Callers revert to the unfenced functions first; no stored data changes.
DROP FUNCTION IF EXISTS device_em.fn_append_stats_synced_batch_v7_fenced(
    INT[], VARCHAR(30)[], VARCHAR(16)[], VARCHAR(1)[], SMALLINT[], BIGINT[],
    REAL[], VARCHAR(16), INT[], BIGINT[], INT[], INT[], INT[], INT[],
    BIGINT[], BIGINT[], INT, INT, INT[], TEXT[], BIGINT[], UUID[], BOOLEAN,
    INTEGER
);
DROP FUNCTION IF EXISTS device_em.fn_em_counter_reading_push_fenced(
    INT[], SMALLINT[], VARCHAR(50)[], DOUBLE PRECISION[], DOUBLE PRECISION[],
    DOUBLE PRECISION[], DOUBLE PRECISION[], INT[], TEXT[], BIGINT[], UUID[],
    BOOLEAN, INTEGER
);
DROP FUNCTION IF EXISTS device_em.fn_upsert_lifetime_fenced(
    INT[], SMALLINT[], VARCHAR(30)[], NUMERIC[], BIGINT[], VARCHAR(16)[],
    INT[], TEXT[], BIGINT[], UUID[], BOOLEAN
);
DROP FUNCTION IF EXISTS device_em.fn_upsert_lifetime_ordered(
    INT[], SMALLINT[], VARCHAR(30)[], NUMERIC[], BIGINT[], VARCHAR(16)[]
);
