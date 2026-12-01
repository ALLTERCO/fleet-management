--------------UP
-- History downloaded after the store started lands below stored_from; the totals job takes it in one older day at a time.
SET search_path TO device_em, public;

-- backfill_from: an older day whose device-days are logged; it joins the store once the log ids up to backfill_log_id are rebuilt.
ALTER TABLE device_em.energy_total_watermark
    ADD COLUMN IF NOT EXISTS backfill_from TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS backfill_log_id BIGINT;

-- One step, TRUE when it changed the watermark: a waiting day joins the store once rebuilt, else the
-- newest older day inside the horizon is logged. Rows written there later are below the threshold, so
-- their writers log them like any late row; waiting on later ids could hold the day for ever.
CREATE OR REPLACE FUNCTION device_em.fn_energy_total_backfill(p_horizon TIMESTAMPTZ)
RETURNS TABLE (moved BOOLEAN)
LANGUAGE plpgsql
AS $$
DECLARE
    v_stored_from TIMESTAMPTZ;
    v_from        TIMESTAMPTZ;
    v_log_id      BIGINT;
    v_day         TIMESTAMPTZ;
BEGIN
    SELECT w.stored_from, w.backfill_from, w.backfill_log_id
      INTO v_stored_from, v_from, v_log_id
      FROM device_em.energy_total_watermark w;
    IF v_stored_from IS NULL THEN
        RETURN QUERY SELECT FALSE;
        RETURN;
    END IF;
    IF v_from IS NOT NULL THEN
        IF EXISTS (SELECT 1 FROM device_em.energy_total_log l
                    WHERE l.id <= v_log_id
                      AND l.day >= (v_from AT TIME ZONE 'UTC')::DATE
                      AND l.day < (v_stored_from AT TIME ZONE 'UTC')::DATE) THEN
            RETURN QUERY SELECT FALSE;
            RETURN;
        END IF;
        UPDATE device_em.energy_total_watermark
           SET stored_from = backfill_from, backfill_from = NULL, backfill_log_id = NULL
         WHERE backfill_from = v_from AND stored_from = v_stored_from;
        RETURN QUERY SELECT FOUND;
        RETURN;
    END IF;
    SELECT date_trunc('day', e.bucket AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
      INTO v_day
      FROM device_em.energy_15min e
     WHERE e.bucket >= p_horizon AND e.bucket < v_stored_from
     ORDER BY e.bucket DESC
     LIMIT 1;
    IF v_day IS NULL THEN
        RETURN QUERY SELECT FALSE;
        RETURN;
    END IF;
    PERFORM device_em.fn_energy_total_seed(v_day, v_stored_from);
    UPDATE device_em.energy_total_watermark
       SET backfill_from = v_day,
           backfill_log_id = (SELECT max(l.id) FROM device_em.energy_total_log l)
     WHERE backfill_from IS NULL AND stored_from = v_stored_from;
    RETURN QUERY SELECT FOUND;
END;
$$;
--------------DOWN
SET search_path TO device_em, public;

DROP FUNCTION IF EXISTS device_em.fn_energy_total_backfill(TIMESTAMPTZ);
-- A waiting day was never in the store, so dropping the marks loses no stored row; its logged device-days stay and are rebuilt.
ALTER TABLE device_em.energy_total_watermark
    DROP COLUMN IF EXISTS backfill_log_id,
    DROP COLUMN IF EXISTS backfill_from;
