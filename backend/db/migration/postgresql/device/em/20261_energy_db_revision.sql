--------------UP
-- App writers replace a Redis revision per organization; any other write to the energy rows replaces this database one.
SET search_path TO device_em, public;

CREATE TABLE device_em.energy_revision (
    singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
    token     UUID NOT NULL
);
INSERT INTO device_em.energy_revision (token) VALUES (gen_random_uuid());

-- A random token, never a counter: a restored database must not bring back a value answers were kept under.
CREATE OR REPLACE FUNCTION device_em.fn_bump_energy_revision()
RETURNS VOID
LANGUAGE sql
AS $$
    INSERT INTO device_em.energy_revision (token) VALUES (gen_random_uuid())
    ON CONFLICT (singleton) DO UPDATE SET token = EXCLUDED.token;
$$;

-- App writers run with fm.energy_writer = 'app' and replace their Redis revision instead.
CREATE OR REPLACE FUNCTION device_em.fn_energy_revision_on_write()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF current_setting('fm.energy_writer', TRUE) IS DISTINCT FROM 'app' THEN
        PERFORM device_em.fn_bump_energy_revision();
    END IF;
    RETURN NULL;
END;
$$;

CREATE TRIGGER trg_energy_revision
AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON device_em.stats
FOR EACH STATEMENT EXECUTE FUNCTION device_em.fn_energy_revision_on_write();

CREATE TRIGGER trg_energy_revision
AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON device_em.energy_15min
FOR EACH STATEMENT EXECUTE FUNCTION device_em.fn_energy_revision_on_write();

-- The writers the app calls: each replaces the Redis revision or leaves work the settle read sees.
ALTER FUNCTION device_em.fn_append_stats_dirty_count SET fm.energy_writer = 'app';
ALTER FUNCTION device_em.fn_append_stats_synced_batch_v7 SET fm.energy_writer = 'app';
ALTER FUNCTION device_em.fn_append_stats_synced_batch_v7_fenced SET fm.energy_writer = 'app';
ALTER FUNCTION device_em.fn_rollup_due_batch SET fm.energy_writer = 'app';
ALTER FUNCTION device_em.fn_em_close_sweep_v7 SET fm.energy_writer = 'app';
ALTER FUNCTION device_em.fn_apply_commodity_repair SET fm.energy_writer = 'app';

-- The close sweep's cursor counts too: the sweep builds blocks below the retention edge, where the backlog sees none.
CREATE OR REPLACE FUNCTION device_em.fn_energy_window_settled(
    p_devices  INT[],
    p_from     TIMESTAMPTZ,
    p_to       TIMESTAMPTZ,
    p_tags     VARCHAR(30)[],
    p_reads_em BOOLEAN,
    p_any_tag  BOOLEAN
)
RETURNS TABLE (settled BOOLEAN, revision UUID)
LANGUAGE sql
STABLE
AS $$
    WITH tracked AS MATERIALIZED (
        SELECT t.device, t.created
          FROM device_em.fn_last_sync_batch(p_devices) t
         WHERE t.channel IS NOT NULL
    )
    SELECT NOT EXISTS (SELECT 1 FROM device_em.fn_rollup_backlog_in_scope(p_devices, p_from, p_to))
           AND NOT EXISTS (SELECT 1 FROM tracked t WHERE t.created < EXTRACT(EPOCH FROM p_to))
           AND NOT EXISTS (
               SELECT 1
                 FROM device_em.sync s
                WHERE s.device = ANY(p_devices)
                  AND s.channel IS NOT NULL
                  AND COALESCE(s.closed_to, time_bucket(INTERVAL '15 min', to_timestamp(s.created)),
                               time_bucket(INTERVAL '15 min', device_em.fn_stats_retention_horizon())) < p_to)
           AND NOT EXISTS (
               SELECT 1
                 FROM device_em.fn_em_incomplete_ranges_v2(
                          ARRAY(SELECT DISTINCT t.device FROM tracked t), p_from, p_to, NULL) r
                WHERE p_any_tag
                   OR CASE WHEN r.kind = 'missing_records' THEN p_reads_em ELSE r.tag = ANY(p_tags) END),
           (SELECT e.token FROM device_em.energy_revision e);
$$;
--------------DOWN
SET search_path TO device_em, public;

DROP FUNCTION IF EXISTS device_em.fn_energy_window_settled(
    INT[], TIMESTAMPTZ, TIMESTAMPTZ, VARCHAR(30)[], BOOLEAN, BOOLEAN);

ALTER FUNCTION device_em.fn_append_stats_dirty_count RESET fm.energy_writer;
ALTER FUNCTION device_em.fn_append_stats_synced_batch_v7 RESET fm.energy_writer;
ALTER FUNCTION device_em.fn_append_stats_synced_batch_v7_fenced RESET fm.energy_writer;
ALTER FUNCTION device_em.fn_rollup_due_batch RESET fm.energy_writer;
ALTER FUNCTION device_em.fn_em_close_sweep_v7 RESET fm.energy_writer;
ALTER FUNCTION device_em.fn_apply_commodity_repair RESET fm.energy_writer;

DROP TRIGGER IF EXISTS trg_energy_revision ON device_em.energy_15min;
DROP TRIGGER IF EXISTS trg_energy_revision ON device_em.stats;
DROP FUNCTION IF EXISTS device_em.fn_energy_revision_on_write();
DROP FUNCTION IF EXISTS device_em.fn_bump_energy_revision();
DROP TABLE IF EXISTS device_em.energy_revision;
