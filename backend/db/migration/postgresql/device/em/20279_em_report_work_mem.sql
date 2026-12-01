--------------UP
SET search_path TO device_em, public;

-- Sort memory for one report read; local to the caller's transaction, never the session.
CREATE OR REPLACE FUNCTION device_em.fn_set_report_work_mem(p_mb INT)
RETURNS VOID
LANGUAGE plpgsql
VOLATILE
AS $$
BEGIN
    IF p_mb IS NULL OR p_mb < 1 OR p_mb > 2048 THEN
        RAISE EXCEPTION 'REPORT_WORK_MEM_INVALID' USING ERRCODE = '22023';
    END IF;
    PERFORM set_config('work_mem', p_mb || 'MB', TRUE);
END;
$$;
--------------DOWN
SET search_path TO device_em, public;

DROP FUNCTION IF EXISTS device_em.fn_set_report_work_mem(INT);
