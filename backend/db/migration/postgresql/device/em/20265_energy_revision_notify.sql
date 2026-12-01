--------------UP
-- Writes outside the app announce themselves with an empty payload, a gap opened by any writer with its organization; every Fleet process replaces that Redis revision.
SET search_path TO device_em, public;

-- The token stays for app versions that still read it from the settle read.
CREATE OR REPLACE FUNCTION device_em.fn_bump_energy_revision()
RETURNS VOID
LANGUAGE sql
AS $$
    INSERT INTO device_em.energy_revision (token) VALUES (gen_random_uuid())
    ON CONFLICT (singleton) DO UPDATE SET token = EXCLUDED.token;
    SELECT pg_notify('fm_energy_revision', '');
$$;

-- Notify per organization, never the token row: imports open gaps often and one row would serialize them.
CREATE OR REPLACE FUNCTION device_em.fn_energy_gap_notify()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    v_org VARCHAR;
BEGIN
    SELECT l.organization_id INTO v_org FROM device.list l WHERE l.id = NEW.device;
    IF v_org IS NOT NULL THEN
        PERFORM pg_notify('fm_energy_revision', v_org);
    END IF;
    RETURN NULL;
END;
$$;

-- A kept answer has no open gap, so only a gap that opens, reopens or moves can change it.
DROP TRIGGER IF EXISTS trg_energy_gap_opened ON device_em.em_incomplete_range;
CREATE TRIGGER trg_energy_gap_opened
AFTER INSERT ON device_em.em_incomplete_range
FOR EACH ROW
WHEN (NEW.resolved_at IS NULL)
EXECUTE FUNCTION device_em.fn_energy_gap_notify();

DROP TRIGGER IF EXISTS trg_energy_gap_moved ON device_em.em_incomplete_range;
CREATE TRIGGER trg_energy_gap_moved
AFTER UPDATE ON device_em.em_incomplete_range
FOR EACH ROW
WHEN (NEW.resolved_at IS NULL
      AND (OLD.resolved_at, OLD.device, OLD.channel, OLD.kind, OLD.tag, OLD.range_from, OLD.range_to)
          IS DISTINCT FROM (NEW.resolved_at, NEW.device, NEW.channel, NEW.kind, NEW.tag, NEW.range_from, NEW.range_to))
EXECUTE FUNCTION device_em.fn_energy_gap_notify();

-- The close cursor holds a window, not the meter: the sweep builds blocks with no revision change, offline channels included.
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
    SELECT NOT EXISTS (SELECT 1 FROM device_em.fn_rollup_backlog_in_scope(p_devices, p_from, p_to))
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
                          ARRAY(SELECT DISTINCT t.device
                                  FROM device_em.fn_last_sync_batch(p_devices) t
                                 WHERE t.channel IS NOT NULL), p_from, p_to, NULL) r
                WHERE p_any_tag
                   OR CASE WHEN r.kind = 'missing_records' THEN p_reads_em ELSE r.tag = ANY(p_tags) END),
           (SELECT e.token FROM device_em.energy_revision e);
$$;
--------------DOWN
SET search_path TO device_em, public;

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

DROP TRIGGER IF EXISTS trg_energy_gap_moved ON device_em.em_incomplete_range;
DROP TRIGGER IF EXISTS trg_energy_gap_opened ON device_em.em_incomplete_range;
DROP FUNCTION IF EXISTS device_em.fn_energy_gap_notify();

CREATE OR REPLACE FUNCTION device_em.fn_bump_energy_revision()
RETURNS VOID
LANGUAGE sql
AS $$
    INSERT INTO device_em.energy_revision (token) VALUES (gen_random_uuid())
    ON CONFLICT (singleton) DO UPDATE SET token = EXCLUDED.token;
$$;
