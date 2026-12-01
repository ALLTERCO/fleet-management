--------------UP
-- LINT-IGNORE: additive-only (deliberate removal of EM writers nothing calls)
-- Production writes EM records through v7; no code, SQL body or job calls these.
DROP FUNCTION IF EXISTS device_em.fn_append_stats_synced_batch(
    INT[], VARCHAR(30)[], VARCHAR(16)[], VARCHAR(1)[], SMALLINT[], BIGINT[],
    REAL[], VARCHAR(16), INT[], BIGINT[], INT[]);
DROP FUNCTION IF EXISTS device_em.fn_append_stats_synced_batch_v2(
    INT[], VARCHAR(30)[], VARCHAR(16)[], VARCHAR(1)[], SMALLINT[], BIGINT[],
    REAL[], VARCHAR(16), INT[], BIGINT[], INT[], INT[]);
DROP FUNCTION IF EXISTS device_em.fn_append_stats_synced_batch_v3(
    INT[], VARCHAR(30)[], VARCHAR(16)[], VARCHAR(1)[], SMALLINT[], BIGINT[],
    REAL[], VARCHAR(16), INT[], BIGINT[], INT[], INT[], INT[], INT[],
    BIGINT[], BIGINT[]);
DROP FUNCTION IF EXISTS device_em.fn_append_stats_synced_batch_v4(
    INT[], VARCHAR(30)[], VARCHAR(16)[], VARCHAR(1)[], SMALLINT[], BIGINT[],
    REAL[], VARCHAR(16), INT[], BIGINT[], INT[], INT[], INT[], INT[],
    BIGINT[], BIGINT[], INT, INT);
DROP FUNCTION IF EXISTS device_em.fn_append_stats_synced_batch_v5(
    INT[], VARCHAR(30)[], VARCHAR(16)[], VARCHAR(1)[], SMALLINT[], BIGINT[],
    REAL[], VARCHAR(16), INT[], BIGINT[], INT[], INT[], INT[], INT[],
    BIGINT[], BIGINT[], INT, INT);
DROP FUNCTION IF EXISTS device_em.fn_append_stats_synced_batch_v6(
    INT[], VARCHAR(30)[], VARCHAR(16)[], VARCHAR(1)[], SMALLINT[], BIGINT[],
    REAL[], VARCHAR(16), INT[], BIGINT[], INT[], INT[], INT[], INT[],
    BIGINT[], BIGINT[], INT, INT);
-- No claim or reader query plans on it; rollup_dirty_ready_bucket serves them.
DROP INDEX IF EXISTS device_em.rollup_dirty_ready_id;
--------------DOWN
-- The writers stay dropped: the app version before this one calls only v7. Older versions roll back by database dump.
CREATE INDEX IF NOT EXISTS rollup_dirty_ready_id ON device_em.rollup_dirty (id) WHERE blocked_at IS NULL;
