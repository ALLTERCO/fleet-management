--------------UP
-- Release 1.92.0 writes EM history through v5; after an image-only rollback to it, v5 hands the same arguments to the current writer.
CREATE OR REPLACE FUNCTION device_em.fn_append_stats_synced_batch_v5(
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
    p_late_debounce_ms INT
)
RETURNS BIGINT
LANGUAGE sql
AS $$
    SELECT device_em.fn_append_stats_synced_batch_v7(
        p_device, p_tag, p_domain, p_phase, p_channel, p_ts, p_val, p_source,
        p_sync_device, p_sync_created, p_sync_channel, p_period,
        p_gap_device, p_gap_channel, p_gap_from, p_gap_to,
        p_close_grace_ms, p_late_debounce_ms
    );
$$;

--------------DOWN
-- The forwarder holds no data; an app that still calls v5 then needs a database restore to roll back.
DROP FUNCTION IF EXISTS device_em.fn_append_stats_synced_batch_v5(
    INT[], VARCHAR(30)[], VARCHAR(16)[], VARCHAR(1)[], SMALLINT[], BIGINT[],
    REAL[], VARCHAR(16), INT[], BIGINT[], INT[], INT[], INT[], INT[],
    BIGINT[], BIGINT[], INT, INT);
